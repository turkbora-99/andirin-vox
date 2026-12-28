package expo.modules.voxradio.network

/**
 * HTTPS polling is a last-resort transport for transient WSS socket failures only.
 * Callers pass whether the active-network direct retry is eligible and whether it
 * has already been selected for this connection attempt.
 */
internal fun shouldFallbackToHttpsPolling(
  errorCode: String?,
  directRetryEligible: Boolean,
  directRetryAlreadySelected: Boolean,
): Boolean {
  val transientSocketFailure = errorCode in setOf(
    "CONNECTION_RESET",
    "SOCKET_TIMEOUT",
    "CONNECTION_ABORTED",
  )
  if (!transientSocketFailure) return false
  return directRetryAlreadySelected || !directRetryEligible
}

/** Reset/timeout/aborted errors get one bound direct retry before HTTPS fallback. */
internal fun shouldRetryDirectRouteBeforeHttpsPolling(
  isBoundToActiveNetwork: Boolean,
  alreadyUsingDirectSocket: Boolean,
  errorCode: String?,
): Boolean = isBoundToActiveNetwork && !alreadyUsingDirectSocket && errorCode in setOf(
  "CONNECTION_RESET",
  "SOCKET_TIMEOUT",
  "CONNECTION_ABORTED",
)

/** Packet events omit roomId by contract; lifecycle events must match the joined room. */
internal fun shouldProcessHttpsRelayEvent(type: String, messageRoomId: String?, expectedRoomId: String): Boolean = when (type) {
  "packet" -> messageRoomId == null || messageRoomId == expectedRoomId
  "peer-joined", "peer-left" -> messageRoomId == expectedRoomId
  else -> false
}
