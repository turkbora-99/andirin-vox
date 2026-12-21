package expo.modules.voxradio.ptt

/** Pure JVM state machine; [clockMs] must be monotonic and is injectable for deterministic tests. */
enum class PttPhase { IDLE, TRANSMITTING, RECEIVING, CHANNEL_BUSY }

data class PttSnapshot(
  val phase: PttPhase = PttPhase.IDLE,
  val speakerId: String? = null,
  val speakerName: String? = null,
  val lastPacketAtMs: Long? = null,
  val rejectedSelfEchoes: Int = 0,
  val rejectedStarts: Int = 0,
)

class PttStateMachine(
  private val selfId: String,
  private val leaseTimeoutMs: Long = 3_000,
  private val clockMs: () -> Long = { System.nanoTime() / 1_000_000L },
) {
  @Volatile private var current = PttSnapshot()

  init {
    require(selfId.isNotBlank()) { "selfId is required" }
    require(leaseTimeoutMs > 0) { "leaseTimeoutMs must be positive" }
  }

  @Synchronized
  fun snapshot(): PttSnapshot = current.copy()

  @Synchronized
  fun beginTransmit(): Boolean {
    expireLease(clockMs())
    if (current.phase != PttPhase.IDLE) {
      current = current.copy(phase = PttPhase.CHANNEL_BUSY, rejectedStarts = current.rejectedStarts + 1)
      return false
    }
    current = current.copy(phase = PttPhase.TRANSMITTING, speakerId = selfId, speakerName = null, lastPacketAtMs = clockMs())
    return true
  }

  @Synchronized
  fun endTransmit(): Boolean {
    if (current.phase != PttPhase.TRANSMITTING || current.speakerId != selfId) return false
    current = current.copy(phase = PttPhase.IDLE, speakerId = null, speakerName = null, lastPacketAtMs = null)
    return true
  }

  @Synchronized
  fun receiveStart(senderId: String, senderName: String): Boolean {
    val now = clockMs()
    if (rejectSelfEcho(senderId)) return false
    expireLease(now)
    val speaker = current.speakerId
    if (speaker != null && speaker != senderId) {
      // The lexicographically smaller ID wins a simultaneous START; the winner keeps transmitting.
      if (current.phase == PttPhase.TRANSMITTING && senderId < selfId) {
        current = current.copy(phase = PttPhase.RECEIVING, speakerId = senderId, speakerName = senderName, lastPacketAtMs = now)
        return true
      }
      if (current.phase != PttPhase.TRANSMITTING) {
        current = current.copy(phase = PttPhase.CHANNEL_BUSY, rejectedStarts = current.rejectedStarts + 1)
      } else {
        current = current.copy(rejectedStarts = current.rejectedStarts + 1)
      }
      return false
    }
    current = current.copy(phase = PttPhase.RECEIVING, speakerId = senderId, speakerName = senderName, lastPacketAtMs = now)
    return true
  }

  @Synchronized
  fun receivePacket(senderId: String, senderName: String): Boolean {
    val now = clockMs()
    if (rejectSelfEcho(senderId)) return false
    expireLease(now)
    val speaker = current.speakerId
    if (speaker != null && speaker != senderId) {
      if (current.phase == PttPhase.TRANSMITTING && senderId < selfId) {
        current = current.copy(phase = PttPhase.RECEIVING, speakerId = senderId, speakerName = senderName, lastPacketAtMs = now)
        return true
      }
      if (current.phase != PttPhase.TRANSMITTING) {
        current = current.copy(phase = PttPhase.CHANNEL_BUSY, rejectedStarts = current.rejectedStarts + 1)
      }
      return false
    }
    current = current.copy(phase = PttPhase.RECEIVING, speakerId = senderId, speakerName = senderName, lastPacketAtMs = now)
    return true
  }

  @Synchronized
  fun receiveEnd(senderId: String): Boolean {
    if (senderId == selfId || current.speakerId != senderId) return false
    current = current.copy(phase = PttPhase.IDLE, speakerId = null, speakerName = null, lastPacketAtMs = null)
    return true
  }

  @Synchronized
  fun tick(): Boolean = expireLease(clockMs())

  @Synchronized
  fun reset() {
    current = PttSnapshot()
  }

  private fun rejectSelfEcho(senderId: String): Boolean {
    if (senderId != selfId) return false
    current = current.copy(rejectedSelfEchoes = current.rejectedSelfEchoes + 1)
    return true
  }

  private fun expireLease(now: Long): Boolean {
    val speaker = current.speakerId
    val lastPacket = current.lastPacketAtMs
    if (speaker == null || speaker == selfId || lastPacket == null || now - lastPacket <= leaseTimeoutMs) return false
    current = current.copy(phase = PttPhase.IDLE, speakerId = null, speakerName = null, lastPacketAtMs = null)
    return true
  }
}
