package expo.modules.voxradio.network

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Test

class WifiInterfaceSelectorTest {
  @Test
  fun `prefers the interface belonging to the active Android Wi-Fi network`() {
    val candidates = listOf(
      WifiInterfaceCandidate("wifi-station", "wlan0", isDefaultNetwork = true),
      WifiInterfaceCandidate("wifi-hotspot", "ap0"),
    )

    assertEquals("wlan0", chooseWifiInterfaceCandidate(candidates)?.interfaceName)
  }

  @Test
  fun `uses the Wi-Fi connection address when cellular is the default network`() {
    val candidates = listOf(
      WifiInterfaceCandidate("wifi-station", "wlan0", matchesWifiAddress = true),
      WifiInterfaceCandidate("wifi-hotspot", "ap0"),
    )

    assertEquals("wlan0", chooseWifiInterfaceCandidate(candidates)?.interfaceName)
  }

  @Test
  fun `uses a single available Wi-Fi candidate when Android exposes only one`() {
    val candidates = listOf(WifiInterfaceCandidate("local-hotspot", "ap0"))

    assertEquals("ap0", chooseWifiInterfaceCandidate(candidates)?.interfaceName)
  }

  @Test
  fun `does not guess when multiple Wi-Fi interfaces cannot be disambiguated`() {
    val candidates = listOf(
      WifiInterfaceCandidate("wifi-station", "wlan0"),
      WifiInterfaceCandidate("wifi-hotspot", "ap0"),
    )

    assertNull(chooseWifiInterfaceCandidate(candidates))
  }
}
