package expo.modules.voxradio.network

import java.util.UUID
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNotEquals
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class WanReconnectPolicyTest {
  @Test
  fun `does not restart for initial callback when no active network was observed before registration`() {
    assertFalse(shouldTriggerNetworkRestart(false, null, "Network-1"))
  }

  @Test
  fun `does not restart when registration callback reports the active network`() {
    assertFalse(shouldTriggerNetworkRestart(true, "Network-1", "Network-1"))
  }

  @Test
  fun `restarts only after an observed network changes`() {
    assertTrue(shouldTriggerNetworkRestart(true, "Network-1", "Network-2"))
    assertTrue(shouldTriggerNetworkRestart(true, null, "Network-2"))
  }

  @Test
  fun `retries reset once with a direct socket only when bound to an active network`() {
    assertTrue(shouldRetryWithDirectSocket(true, false, "CONNECTION_RESET"))
    assertFalse(shouldRetryWithDirectSocket(false, false, "CONNECTION_RESET"))
    assertFalse(shouldRetryWithDirectSocket(true, true, "CONNECTION_RESET"))
    assertFalse(shouldRetryWithDirectSocket(true, false, "SOCKET_TIMEOUT"))
  }

  @Test
  fun `allocates a fresh relay peer id for each connection attempt`() {
    val ids = listOf(
      UUID.fromString("00000000-0000-0000-0000-000000000001"),
      UUID.fromString("00000000-0000-0000-0000-000000000002"),
    ).iterator()
    val generator = WanPeerIdGenerator { ids.next() }

    val first = generator.next()
    val second = generator.next()

    assertEquals(32, first.length)
    assertEquals(32, second.length)
    assertNotEquals(first, second)
  }

  @Test
  fun `detects a conflicting station id only when the remote session differs`() {
    assertTrue(isStationIdConflict("AV-LOCAL", 1, "AV-LOCAL", 2))
    assertFalse(isStationIdConflict("AV-LOCAL", 1, "AV-LOCAL", 1))
    assertFalse(isStationIdConflict("AV-LOCAL", 1, "AV-REMOTE", 2))
  }

  @Test
  fun `rate limits duplicate station id warnings`() {
    assertTrue(shouldReportStationIdConflict(10_000, 0))
    assertFalse(shouldReportStationIdConflict(17_999, 10_000))
    assertTrue(shouldReportStationIdConflict(18_000, 10_000))
  }
}
