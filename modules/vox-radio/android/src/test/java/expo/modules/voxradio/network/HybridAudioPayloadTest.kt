package expo.modules.voxradio.network

import expo.modules.voxradio.audio.PassThroughOpusCodec
import org.junit.jupiter.api.Assertions.assertArrayEquals
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertNotNull
import org.junit.jupiter.api.Test

class HybridAudioPayloadTest {
  @Test
  fun `round trips PCM16 frame without changing its contents`() {
    val pcm = ByteArray(PassThroughOpusCodec.FRAME_BYTES) { (it % 97).toByte() }
    val unpacked = HybridAudioPayload.unpack(HybridAudioPayload.pack(false, pcm)!!)

    assertNotNull(unpacked)
    assertEquals(false, unpacked!!.first)
    assertArrayEquals(pcm, unpacked.second)
  }

  @Test
  fun `round trips variable length Opus payload`() {
    val opus = byteArrayOf(8, 5, 3, 1)
    val unpacked = HybridAudioPayload.unpack(HybridAudioPayload.pack(true, opus)!!)

    assertNotNull(unpacked)
    assertEquals(true, unpacked!!.first)
    assertArrayEquals(opus, unpacked.second)
  }

  @Test
  fun `rejects malformed codec tags and invalid payload sizes`() {
    assertNull(HybridAudioPayload.pack(false, byteArrayOf(1)))
    assertNull(HybridAudioPayload.pack(true, byteArrayOf()))
    assertNull(HybridAudioPayload.unpack(byteArrayOf()))
    assertNull(HybridAudioPayload.unpack(byteArrayOf(2, 1)))
    assertNull(HybridAudioPayload.unpack(byteArrayOf(0, 1)))
  }
}
