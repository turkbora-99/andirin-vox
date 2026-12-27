package expo.modules.voxradio.network

/** Safe transport state for UI/diagnostics. Never contains channel keys, room IDs, or proofs. */
enum class WanConnectionPhase {
  PREPARING,
  CONNECTING,
  JOINING,
  WAITING_FOR_PEER,
  VERIFYING_PEER,
  RETRYING,
  READY,
  ERROR,
}

enum class WanNetworkBinding {
  ACTIVE_NETWORK,
  ACTIVE_NETWORK_DIRECT,
  PROCESS_DEFAULT,
}

data class WanConnectionStatus(
  val phase: WanConnectionPhase,
  val detail: String,
  val relayPeerCount: Int = 0,
  val retryAttempt: Int = 0,
  val errorClass: String? = null,
  val httpStatus: Int? = null,
  val closeCode: Int? = null,
  val errorCode: String? = null,
  val networkBinding: WanNetworkBinding = WanNetworkBinding.PROCESS_DEFAULT,
)
