package expo.modules.voxradio.network

import java.util.TreeMap

/** Bounded sequence reorder buffer for variable-length encoded frames such as WAN Opus. */
class EncodedPacketJitterBuffer(
  private val capacity: Int = 8,
  private val maxPacketBytes: Int = 1_275,
) {
  private val frames = TreeMap<Long, ByteArray>()
  private var expected: Long? = null

  init {
    require(capacity > 0) { "capacity must be positive" }
    require(maxPacketBytes > 0) { "maxPacketBytes must be positive" }
  }

  @Synchronized
  fun offer(sequence: Long, bytes: ByteArray): Boolean {
    if (sequence !in 0..0xffff_ffffL || bytes.isEmpty() || bytes.size > maxPacketBytes) return false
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
    expected = (sequence + 1) and 0xffff_ffffL
    return sequence to data
  }

  @Synchronized
  fun reset() {
    frames.clear()
    expected = null
  }
}
