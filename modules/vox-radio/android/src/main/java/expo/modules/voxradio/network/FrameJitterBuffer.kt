package expo.modules.voxradio.network

import expo.modules.voxradio.audio.PassThroughOpusCodec
import java.util.TreeMap

/** Small bounded playout queue; a null result for an expected sequence is a PLC/silence signal. */
class FrameJitterBuffer(private val capacity: Int = 8) {
  private val frames = TreeMap<Long, ByteArray>()
  private var expected: Long? = null

  @Synchronized
  fun offer(sequence: Long, bytes: ByteArray): Boolean {
    if (sequence !in 0..0xffffffffL || bytes.size != PassThroughOpusCodec.FRAME_BYTES) return false
    if (expected == null) expected = sequence
    val next = expected ?: sequence
    if (sequence < next || frames.containsKey(sequence)) return false
    if (frames.size >= capacity) {
      val farthest = frames.lastKey()
      if (sequence >= farthest) return false
      frames.remove(farthest)
    }
    frames[sequence] = bytes.copyOf()
    return true
  }

  @Synchronized
  fun poll(): Pair<Long, ByteArray?>? {
    val sequence = expected ?: return null
    val data = frames.remove(sequence)
    expected = (sequence + 1) and 0xffffffffL
    return sequence to data
  }

  @Synchronized
  fun reset() {
    frames.clear()
    expected = null
  }
}
