package expo.modules.voxradio.protocol

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class RadioProtocolTest {
  private val secret = "andirin-vox-test-key-is-at-least-32-bytes".toByteArray(Charsets.UTF_8)

  @Test
  fun `round trips an authenticated text packet`() {
    val packet = RadioPacket(FrameType.TEXT, channel = 3, sequence = 42, timestampMs = 1_700_000_000_123, senderId = "ekip-1", payload = "Dağ geçidi".toByteArray(Charsets.UTF_8), sessionId = 0x12345678L)
    val encoded = RadioProtocol.encode(packet, secret)
    val decoded = RadioProtocol.decode(encoded, secret)

    assertEquals(2, encoded[2].toInt())
    assertEquals(FrameType.TEXT, decoded?.type)
    assertEquals(3, decoded?.channel)
    assertEquals(42L, decoded?.sequence)
    assertEquals(1_700_000_000_000L, decoded?.timestampMs)
    assertEquals(packet.sessionId, decoded?.sessionId)
    assertEquals(packet.senderId, decoded?.senderId)
    assertEquals("Dağ geçidi", decoded?.payload?.toString(Charsets.UTF_8))
  }

  @Test
  fun `rejects truncated modified and wrong-key packets`() {
    val packet = RadioPacket(FrameType.TEXT, 1, 9, 1_700_000_000_000, "station-a", byteArrayOf(1, 2, 3))
    val encoded = RadioProtocol.encode(packet, secret)

    assertNull(RadioProtocol.decode(encoded.copyOf(9), secret))
    assertNull(RadioProtocol.decode(encoded, "wrong-key-that-is-at-least-32-bytes".toByteArray(Charsets.UTF_8)))
    val changed = encoded.copyOf().also { it[5] = (it[5].toInt() xor 0x01).toByte() }
    assertNull(RadioProtocol.decode(changed, secret))
  }

  @Test
  fun `round trips location accuracy and elevation sentinels`() {
    val payload = RadioProtocol.locationPayload(37.57639, 36.35056, 7.5, 1050.0)
    val decoded = RadioProtocol.parseLocation(payload)
    assertEquals(37.57639, decoded?.get("latitude"))
    assertEquals(36.35056, decoded?.get("longitude"))
    assertEquals(7.5, decoded?.get("accuracyM"))
    assertEquals(1050.0, decoded?.get("altitudeM"))

    val noMeasurements = RadioProtocol.parseLocation(RadioProtocol.locationPayload(0.0, 0.0, null, null))
    assertTrue(noMeasurements?.get("accuracyM") == null)
    assertTrue(noMeasurements?.get("altitudeM") == null)

    val belowSeaLevel = RadioProtocol.parseLocation(RadioProtocol.locationPayload(-33.9, 151.2, 4.0, -300.0))
    assertEquals(-300.0, belowSeaLevel?.get("altitudeM"))
  }

  @Test
  fun `rejects malformed UTF-8 instead of replacing it`() {
    assertEquals(null, RadioProtocol.decodeUtf8(byteArrayOf(0xc3.toByte(), 0x28)))
    assertEquals("Dağ", RadioProtocol.decodeUtf8("Dağ".toByteArray(Charsets.UTF_8)))
  }
}
