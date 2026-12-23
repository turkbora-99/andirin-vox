package expo.modules.voxradio.protocol

import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.charset.CharacterCodingException
import java.nio.charset.CodingErrorAction
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Mac
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

enum class FrameType(val id: Int) {
  START(1), AUDIO(2), END(3), HEARTBEAT(4), TEXT(5), LOCATION(6), LIVE_LOCATION(7);

  companion object {
    fun fromId(id: Int): FrameType? = entries.firstOrNull { it.id == id }
  }
}

data class RadioPacket(
  val type: FrameType,
  val channel: Int,
  val sequence: Long,
  val timestampMs: Long,
  val senderId: String,
  val payload: ByteArray,
  val sessionId: Long = 0,
)

object RadioProtocol {
  const val HEADER_BYTES = 20
  const val TAG_BYTES = 16
  const val MAX_PACKET_BYTES = 1200
  private const val MAX_SENDER_BYTES = 32
  private const val MIN_SECRET_BYTES = 32
  private const val MAX_TIMESTAMP_MS = 0xffffffffL * 1_000L + 999L
  private const val CLEAR_VERSION = 2
  private const val ENCRYPTED_VERSION = 3
  private const val GCM_NONCE_BYTES = 12
  private const val GCM_TAG_BITS = 128
  private const val MAGIC = 0x5658
  private val secureRandom = SecureRandom()

  fun encode(packet: RadioPacket, secret: ByteArray, encryptionEnabled: Boolean = false): ByteArray {
    require(secret.size >= MIN_SECRET_BYTES) { "Channel key must be at least 32 UTF-8 bytes" }
    require(packet.channel in 1..15) { "Channel must be in 1..15" }
    require(packet.sequence in 0..0xffffffffL) { "Sequence is outside unsigned 32-bit range" }
    require(packet.sessionId in 0..0xffffffffL) { "Session ID is outside unsigned 32-bit range" }
    require(packet.timestampMs in 0..MAX_TIMESTAMP_MS) { "Timestamp is outside protocol range" }
    val sender = packet.senderId.trim().toByteArray(Charsets.UTF_8)
    require(sender.isNotEmpty() && sender.size <= MAX_SENDER_BYTES) { "Sender ID must be 1..32 UTF-8 bytes" }
    val wirePayloadSize = packet.payload.size + if (encryptionEnabled) GCM_NONCE_BYTES + TAG_BYTES else 0
    val signedSize = HEADER_BYTES + sender.size + wirePayloadSize
    require(signedSize + TAG_BYTES <= MAX_PACKET_BYTES) { "UDP payload exceeds safe limit" }
    require(wirePayloadSize <= 0xffff) { "Payload length exceeds protocol field" }

    val signed = ByteBuffer.allocate(signedSize).order(ByteOrder.BIG_ENDIAN)
    signed.putShort(MAGIC.toShort())
    signed.put((if (encryptionEnabled) ENCRYPTED_VERSION else CLEAR_VERSION).toByte())
    signed.put(packet.type.id.toByte())
    signed.put(packet.channel.toByte())
    signed.putInt(packet.sequence.toInt())
    signed.putInt((packet.timestampMs / 1_000L).toInt())
    signed.putInt(packet.sessionId.toInt())
    signed.put(sender.size.toByte())
    signed.putShort(wirePayloadSize.toShort())
    signed.put(sender)
    if (encryptionEnabled) {
      val aad = signed.array().copyOfRange(0, HEADER_BYTES + sender.size)
      val nonce = ByteArray(GCM_NONCE_BYTES).also(secureRandom::nextBytes)
      val aesKey = MessageDigest.getInstance("SHA-256").digest(secret)
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(aesKey, "AES"), GCMParameterSpec(GCM_TAG_BITS, nonce))
      cipher.updateAAD(aad)
      signed.put(nonce).put(cipher.doFinal(packet.payload))
      aesKey.fill(0)
    } else {
      signed.put(packet.payload)
    }
    val authenticated = signed.array()
    val tag = mac(secret, authenticated).copyOf(TAG_BYTES)
    return authenticated + tag
  }

  fun decode(bytes: ByteArray, secret: ByteArray, encryptionEnabled: Boolean = false): RadioPacket? {
    if (secret.size < MIN_SECRET_BYTES || bytes.size < HEADER_BYTES + 1 + TAG_BYTES || bytes.size > MAX_PACKET_BYTES) return null
    val view = ByteBuffer.wrap(bytes).order(ByteOrder.BIG_ENDIAN)
    if (view.short.toInt() and 0xffff != MAGIC) return null
    val version = view.get().toInt() and 0xff
    if (version != CLEAR_VERSION && version != ENCRYPTED_VERSION) return null
    if ((version == ENCRYPTED_VERSION) != encryptionEnabled) return null
    val type = FrameType.fromId(view.get().toInt() and 0xff) ?: return null
    val channel = view.get().toInt() and 0xff
    if (channel !in 1..15) return null
    val sequence = view.int.toLong() and 0xffffffffL
    val timestamp = (view.int.toLong() and 0xffffffffL) * 1_000L
    val sessionId = view.int.toLong() and 0xffffffffL
    val senderLength = view.get().toInt() and 0xff
    val payloadLength = view.short.toInt() and 0xffff
    if (senderLength !in 1..MAX_SENDER_BYTES) return null
    val signedLength = HEADER_BYTES + senderLength + payloadLength
    if (signedLength + TAG_BYTES != bytes.size) return null

    val expected = mac(secret, bytes.copyOfRange(0, signedLength)).copyOf(TAG_BYTES)
    val actual = bytes.copyOfRange(signedLength, bytes.size)
    if (!MessageDigest.isEqual(expected, actual)) return null

    val sender = decodeUtf8(bytes.copyOfRange(HEADER_BYTES, HEADER_BYTES + senderLength))?.takeIf { it.isNotBlank() } ?: return null
    val payloadStart = HEADER_BYTES + senderLength
    var payload = bytes.copyOfRange(payloadStart, signedLength)
    if (version == ENCRYPTED_VERSION) {
      if (payload.size < GCM_NONCE_BYTES + TAG_BYTES) return null
      val nonce = payload.copyOfRange(0, GCM_NONCE_BYTES)
      val sealed = payload.copyOfRange(GCM_NONCE_BYTES, payload.size)
      val aesKey = MessageDigest.getInstance("SHA-256").digest(secret)
      payload = try {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(aesKey, "AES"), GCMParameterSpec(GCM_TAG_BITS, nonce))
        cipher.updateAAD(bytes.copyOfRange(0, payloadStart))
        cipher.doFinal(sealed)
      } catch (_: Exception) {
        return null
      } finally { aesKey.fill(0) }
    }
    return RadioPacket(type, channel, sequence, timestamp, sender, payload, sessionId)
  }

  fun decodeUtf8(bytes: ByteArray): String? = try {
    Charsets.UTF_8.newDecoder()
      .onMalformedInput(CodingErrorAction.REPORT)
      .onUnmappableCharacter(CodingErrorAction.REPORT)
      .decode(ByteBuffer.wrap(bytes))
      .toString()
  } catch (_: CharacterCodingException) {
    null
  }

  fun locationPayload(latitude: Double, longitude: Double, accuracyM: Double?, altitudeM: Double?): ByteArray {
    require(latitude.isFinite() && latitude in -90.0..90.0) { "Invalid latitude" }
    require(longitude.isFinite() && longitude in -180.0..180.0) { "Invalid longitude" }
    require(accuracyM == null || (accuracyM.isFinite() && accuracyM in 0.0..100_000.0)) { "Invalid accuracy" }
    require(altitudeM == null || (altitudeM.isFinite() && altitudeM in -1_000.0..10_000.0)) { "Invalid altitude" }
    return ByteBuffer.allocate(24).order(ByteOrder.BIG_ENDIAN)
      .putDouble(latitude).putDouble(longitude)
      .putFloat((accuracyM ?: -1.0).toFloat()).putFloat((altitudeM ?: Double.NaN).toFloat()).array()
  }

  fun parseLocation(payload: ByteArray): Map<String, Any?>? {
    if (payload.size != 24) return null
    val data = ByteBuffer.wrap(payload).order(ByteOrder.BIG_ENDIAN)
    val latitude = data.double
    val longitude = data.double
    val accuracy = data.float.toDouble()
    val altitude = data.float.toDouble()
    if (!latitude.isFinite() || latitude !in -90.0..90.0 || !longitude.isFinite() || longitude !in -180.0..180.0) return null
    if (accuracy != -1.0 && (!accuracy.isFinite() || accuracy !in 0.0..100_000.0)) return null
    if (!altitude.isNaN() && (!altitude.isFinite() || altitude !in -1_000.0..10_000.0)) return null
    return mapOf(
      "latitude" to latitude,
      "longitude" to longitude,
      "accuracyM" to accuracy.takeIf { it >= 0 && it.isFinite() },
      "altitudeM" to altitude.takeIf { it.isFinite() },
    )
  }

  private fun mac(secret: ByteArray, bytes: ByteArray): ByteArray {
    val mac = Mac.getInstance("HmacSHA256")
    mac.init(SecretKeySpec(secret, "HmacSHA256"))
    return mac.doFinal(bytes)
  }
}
