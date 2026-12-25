package expo.modules.voxradio.audio

/**
 * Reassembles arbitrary AudioRecord byte counts into exact PCM frames. AudioRecord is permitted
 * to return fewer bytes than requested; those bytes must not be zero-padded and sent as a frame.
 */
class PcmFrameAccumulator(private val frameBytes: Int) {
  private val pending = ByteArray(frameBytes)
  private var pendingSize = 0

  init {
    require(frameBytes > 0) { "frameBytes must be positive" }
  }

  @Synchronized
  fun append(input: ByteArray, byteCount: Int): List<ByteArray> {
    require(byteCount in 0..input.size) { "byteCount must be within the input buffer" }
    if (byteCount == 0) return emptyList()

    val frames = ArrayList<ByteArray>((pendingSize + byteCount) / frameBytes)
    var offset = 0
    while (offset < byteCount) {
      val copyCount = minOf(frameBytes - pendingSize, byteCount - offset)
      input.copyInto(pending, pendingSize, offset, offset + copyCount)
      pendingSize += copyCount
      offset += copyCount

      if (pendingSize == frameBytes) {
        frames.add(pending.copyOf())
        pendingSize = 0
      }
    }
    return frames
  }

  @Synchronized
  fun reset() {
    pendingSize = 0
  }
}
