package expo.modules.voxradio.network

/** Stable description used to select a Wi-Fi route without guessing from interface enumeration order. */
internal data class WifiInterfaceCandidate(
  val networkId: String,
  val interfaceName: String,
  val isDefaultNetwork: Boolean = false,
  val matchesWifiAddress: Boolean = false,
)

/**
 * Prefer Android's actual default Wi-Fi network, then WifiManager's associated IP address.
 * If neither disambiguates multiple Wi-Fi routes, return null rather than selecting an arbitrary AP.
 */
internal fun chooseWifiInterfaceCandidate(
  candidates: List<WifiInterfaceCandidate>,
): WifiInterfaceCandidate? {
  val unique = candidates.distinctBy { it.networkId to it.interfaceName }
  val defaultCandidates = unique.filter { it.isDefaultNetwork }
  if (defaultCandidates.size == 1) return defaultCandidates.single()
  if (defaultCandidates.size > 1) return null

  val addressCandidates = unique.filter { it.matchesWifiAddress }
  if (addressCandidates.size == 1) return addressCandidates.single()
  if (addressCandidates.size > 1) return null

  return unique.singleOrNull()
}
