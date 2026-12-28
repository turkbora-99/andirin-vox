package expo.modules.voxradio.network

import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class WanRelayFallbackPolicyTest {
  @Test
  fun `waits for eligible direct retry before polling fallback`() {
    for (code in TRANSIENT_ERRORS) {
      assertTrue(shouldRetryDirectRouteBeforeHttpsPolling(true, false, code))
      assertFalse(shouldRetryDirectRouteBeforeHttpsPolling(false, false, code))
      assertFalse(shouldRetryDirectRouteBeforeHttpsPolling(true, true, code))
      assertFalse(shouldFallbackToHttpsPolling(code, directRetryEligible = true, directRetryAlreadySelected = false))
      assertTrue(shouldFallbackToHttpsPolling(code, directRetryEligible = true, directRetryAlreadySelected = true))
    }
  }

  @Test
  fun `falls back on transient socket error when direct retry is ineligible`() {
    for (code in TRANSIENT_ERRORS) {
      assertTrue(shouldFallbackToHttpsPolling(code, directRetryEligible = false, directRetryAlreadySelected = false))
    }
  }

  @Test
  fun `does not fall back for permanent http or non-transient failures`() {
    for (code in listOf("HTTP_400", "HTTP_401", "HTTP_404", "HTTP_408", "HTTP_429", "HTTP_500", "DNS_LOOKUP_FAILED", "TLS_HANDSHAKE_FAILED", "CONNECTION_REFUSED")) {
      assertFalse(shouldRetryDirectRouteBeforeHttpsPolling(true, false, code))
      assertFalse(shouldFallbackToHttpsPolling(code, directRetryEligible = false, directRetryAlreadySelected = true))
    }
  }

  @Test
  fun `accepts packet events without room id but gates lifecycle events by room`() {
    val roomId = "room-one"
    assertTrue(shouldProcessHttpsRelayEvent("packet", null, roomId))
    assertFalse(shouldProcessHttpsRelayEvent("packet", "room-two", roomId))
    assertTrue(shouldProcessHttpsRelayEvent("peer-joined", roomId, roomId))
    assertFalse(shouldProcessHttpsRelayEvent("peer-left", "room-two", roomId))
    assertFalse(shouldProcessHttpsRelayEvent("error", roomId, roomId))
  }

  private companion object {
    val TRANSIENT_ERRORS = listOf("CONNECTION_RESET", "SOCKET_TIMEOUT", "CONNECTION_ABORTED")
  }
}
