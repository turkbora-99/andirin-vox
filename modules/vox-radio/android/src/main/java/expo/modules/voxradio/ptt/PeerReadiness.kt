package expo.modules.voxradio.ptt

/** Local socket readiness alone is not proof that a usable radio peer has been found. */
internal object PeerReadiness {
  fun isReady(hasUsableTransport: Boolean, verifiedStationCount: Int): Boolean =
    hasUsableTransport && verifiedStationCount > 0
}
