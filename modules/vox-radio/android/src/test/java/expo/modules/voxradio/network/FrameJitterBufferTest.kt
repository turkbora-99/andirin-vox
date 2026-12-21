package expo.modules.voxradio.network

import expo.modules.voxradio.audio.PassThroughOpusCodec
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class FrameJitterBufferTest {
  @Test
  fun `accepts only the fixed 20 millisecond PCM frame size`() {
    val buffer = FrameJitterBuffer()
    assertFalse(buffer.offer(1, ByteArray(PassThroughOpusCodec.FRAME_BYTES - 1)))
    assertTrue(buffer.offer(1, ByteArray(PassThroughOpusCodec.FRAME_BYTES)))
    assertFalse(buffer.offer(2, ByteArray(PassThroughOpusCodec.FRAME_BYTES + 1)))
  }
}
