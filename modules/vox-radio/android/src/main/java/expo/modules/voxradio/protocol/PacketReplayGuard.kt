package expo.modules.voxradio.protocol

private const val UINT32_MASK = 0xffffffffL
private const val UINT32_HALF = 0x80000000L
private const val WINDOW_SIZE = 32
private const val MAX_TRACKED_STREAMS = 128

/** Sliding window accepts short UDP reordering while rejecting duplicate/old sequence numbers. */
class SequenceReplayWindow(private val windowSize: Int = WINDOW_SIZE) {
  private var highest: Long? = null
  private var bitmap = 0L

  init {
    require(windowSize in 1..64) { "windowSize must be 1..64" }
  }

  @Synchronized
  fun accept(sequence: Long): Boolean {
    if (sequence !in 0..UINT32_MASK) return false
    val previous = highest
    if (previous == null) {
      highest = sequence
      bitmap = 1L
      return true
    }

    val forward = (sequence - previous) and UINT32_MASK
    if (forward == 0L) return false
    if (forward < UINT32_HALF) {
      bitmap = if (forward >= windowSize) 1L else (bitmap shl forward.toInt()) or 1L
      highest = sequence
      return true
    }

    val behind = (previous - sequence) and UINT32_MASK
    if (behind >= windowSize) return false
    val bit = 1L shl behind.toInt()
    if ((bitmap and bit) != 0L) return false
    bitmap = bitmap or bit
    return true
  }
}

/** Bounds replay state while keeping independent windows for each signed stream. */
class PacketReplayGuard(private val maxTrackedStreams: Int = MAX_TRACKED_STREAMS) {
  private data class StreamKey(val senderId: String, val sessionId: Long, val type: FrameType)

  private val windows = LinkedHashMap<StreamKey, SequenceReplayWindow>(16, 0.75f, true)

  init {
    require(maxTrackedStreams > 0) { "maxTrackedStreams must be positive" }
  }

  @Synchronized
  fun accept(senderId: String, sessionId: Long, type: FrameType, sequence: Long): Boolean {
    if (senderId.isBlank() || sessionId !in 0..UINT32_MASK) return false
    val key = StreamKey(senderId, sessionId, type)
    val window = windows[key] ?: SequenceReplayWindow().also { windows[key] = it }
    val accepted = window.accept(sequence)
    while (windows.size > maxTrackedStreams) {
      val iterator = windows.entries.iterator()
      if (!iterator.hasNext()) break
      iterator.next()
      iterator.remove()
    }
    return accepted
  }

  @Synchronized
  fun reset() {
    windows.clear()
  }
}
