package expo.modules.voxradio.network

import expo.modules.voxradio.audio.PassThroughOpusCodec
import expo.modules.voxradio.audio.WanOpusCodec

/** Transport-local tag used only inside the HYBRID jitter buffer; it is not added to LAN packets. */
internal object HybridAudioPayload {
  private const val PCM16 = 0
  private const val OPUS = 1

  fun pack(isOpus: Boolean, payload: ByteArray): ByteArray? {
    if (isOpus) {
      if (payload.isEmpty() || payload.size > WanOpusCodec.MAX_OPUS_PACKET_BYTES) return null
    } else if (payload.size != PassThroughOpusCodec.FRAME_BYTES) {
      return null
    }
    return byteArrayOf(if (isOpus) OPUS.toByte() else PCM16.toByte()) + payload
  }

  fun unpack(frame: ByteArray): Pair<Boolean, ByteArray>? {
    if (frame.size < 2) return null
    val payload = frame.copyOfRange(1, frame.size)
    return when (frame[0].toInt() and 0xff) {
      PCM16 -> if (payload.size == PassThroughOpusCodec.FRAME_BYTES) false to payload else null
      OPUS -> if (payload.size <= WanOpusCodec.MAX_OPUS_PACKET_BYTES) true to payload else null
      else -> null
    }
  }
}
