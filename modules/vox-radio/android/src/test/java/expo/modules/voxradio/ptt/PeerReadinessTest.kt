package expo.modules.voxradio.ptt

import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class PeerReadinessTest {
  @Test
  fun `requires an open transport and a verified remote station`() {
    assertFalse(PeerReadiness.isReady(hasUsableTransport = false, verifiedStationCount = 1))
    assertFalse(PeerReadiness.isReady(hasUsableTransport = true, verifiedStationCount = 0))
    assertTrue(PeerReadiness.isReady(hasUsableTransport = true, verifiedStationCount = 1))
  }
}
