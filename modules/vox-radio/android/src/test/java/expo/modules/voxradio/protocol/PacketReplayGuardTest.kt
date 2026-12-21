package expo.modules.voxradio.protocol

import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class PacketReplayGuardTest {
  @Test
  fun `rejects duplicates while allowing bounded reordering per sender session and type`() {
    val guard = PacketReplayGuard()
    assertTrue(guard.accept("unit-a", 10, FrameType.AUDIO, 5))
    assertFalse(guard.accept("unit-a", 10, FrameType.AUDIO, 5))
    assertTrue(guard.accept("unit-a", 10, FrameType.AUDIO, 4))
    assertFalse(guard.accept("unit-a", 10, FrameType.AUDIO, 4))
    assertTrue(guard.accept("unit-a", 10, FrameType.TEXT, 5))
    assertTrue(guard.accept("unit-a", 11, FrameType.AUDIO, 5))
  }

  @Test
  fun `handles unsigned wrap and rejects packets outside the window`() {
    val window = SequenceReplayWindow()
    assertTrue(window.accept(0xffffffffL))
    assertTrue(window.accept(0))
    assertFalse(window.accept(0xffffffffL))
    assertTrue(window.accept(40))
    assertFalse(window.accept(0))
  }
}
