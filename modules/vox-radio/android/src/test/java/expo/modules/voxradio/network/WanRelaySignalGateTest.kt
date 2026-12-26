package expo.modules.voxradio.network

import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class WanRelaySignalGateTest {
  private val roomId = "a".repeat(64)

  @Test
  fun `accepts server error messages without roomId`() {
    assertTrue(WanRelaySignalGate.shouldProcess("error", null, roomId))
  }

  @Test
  fun `still accepts a socket-scoped server error with a different roomId`() {
    assertTrue(WanRelaySignalGate.shouldProcess("error", "other-room", roomId))
  }

  @Test
  fun `requires the expected room for normal signaling messages`() {
    assertTrue(WanRelaySignalGate.shouldProcess("joined", roomId, roomId))
    assertFalse(WanRelaySignalGate.shouldProcess("joined", null, roomId))
    assertFalse(WanRelaySignalGate.shouldProcess("peer-joined", "other-room", roomId))
  }
}
