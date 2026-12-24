package expo.modules.voxradio.audio

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class WanOpusCodecTest {
  @Test
  fun `encodes one 20ms frame and decodes to exactly 640 PCM bytes`() {
    val codec = WanOpusCodec()
    val pcm = ByteArray(PassThroughOpusCodec.FRAME_BYTES) { index ->
      // Bounded deterministic mono signal, represented as little-endian PCM16.
      val sample = ((index / 2 % 64) - 32) * 256
      if (index % 2 == 0) sample.toByte() else (sample shr 8).toByte()
    }

    val opus = codec.encode(pcm)
    val decoded = codec.decode(opus)

    assertTrue(opus.isNotEmpty())
    assertTrue(opus.size <= WanOpusCodec.MAX_OPUS_PACKET_BYTES)
    assertTrue(opus.size != PassThroughOpusCodec.FRAME_BYTES)
    assertEquals(PassThroughOpusCodec.FRAME_BYTES, decoded.size)
  }
}
