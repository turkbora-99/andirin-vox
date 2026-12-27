package expo.modules.voxradio.network

import java.util.UUID

/** The first callback after registration reports the already-active network, not a transition. */
internal fun shouldTriggerNetworkRestart(
  hasObservedDefaultNetwork: Boolean,
  currentNetworkKey: String?,
  nextNetworkKey: String,
): Boolean = hasObservedDefaultNetwork && currentNetworkKey != nextNetworkKey

/** A reset on a network-bound socket gets one direct/no-proxy retry before ordinary backoff. */
internal fun shouldRetryWithDirectSocket(
  isBoundToActiveNetwork: Boolean,
  alreadyUsingDirectSocket: Boolean,
  errorCode: String?,
): Boolean = isBoundToActiveNetwork && !alreadyUsingDirectSocket && errorCode == "CONNECTION_RESET"

internal class WanPeerIdGenerator(private val uuidFactory: () -> UUID = { UUID.randomUUID() }) {
  fun next(): String = uuidFactory().toString().replace("-", "").lowercase().take(32)
}

internal fun isStationIdConflict(
  localSenderId: String,
  localSessionId: Long,
  packetSenderId: String,
  packetSessionId: Long,
): Boolean = packetSenderId == localSenderId && packetSessionId != localSessionId

internal fun shouldReportStationIdConflict(nowElapsedMs: Long, lastWarningElapsedMs: Long): Boolean =
  lastWarningElapsedMs <= 0L || nowElapsedMs - lastWarningElapsedMs >= STATION_ID_CONFLICT_WARNING_INTERVAL_MS

internal const val STATION_ID_CONFLICT_WARNING_INTERVAL_MS = 8_000L
