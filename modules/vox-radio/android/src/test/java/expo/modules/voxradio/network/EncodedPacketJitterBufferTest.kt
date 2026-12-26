package expo.modules.voxradio.network

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class EncodedPacketJitterBufferTest {
  @Test
  fun `accepts variable encoded packet lengths and returns them in sequence order`() {
    val buffer = EncodedPacketJitterBuffer(capacity = 4, maxPacketBytes = 1_275)
    val shortFrame = byteArrayOf(1, 2, 3)
    val longFrame = ByteArray(219) { it.toByte() }

    assertTrue(buffer.offer(10, shortFrame))
    assertTrue(buffer.offer(12, longFrame))
    assertTrue(buffer.offer(11, byteArrayOf(8, 9)))
    assertFalse(buffer.offer(11, byteArrayOf(99)))
    assertEquals(10L to shortFrame.toList(), buffer.poll()?.let { it.first to it.second?.toList() })
    assertEquals(11L to listOf<Byte>(8, 9), buffer.poll()?.let { it.first to it.second?.toList() })
    assertEquals(12L to longFrame.toList(), buffer.poll()?.let { it.first to it.second?.toList() })
    assertEquals(13L to null, buffer.poll()?.let { it.first to it.second?.toList() })
  }

  @Test
  fun `rejects empty and oversized packets and bounds queued frames`() {
    val buffer = EncodedPacketJitterBuffer(capacity = 2, maxPacketBytes = 4)
    assertFalse(buffer.offer(1, byteArrayOf()))
    assertFalse(buffer.offer(1, ByteArray(5)))
    assertTrue(buffer.offer(10, byteArrayOf(10)))
    assertTrue(buffer.offer(12, byteArrayOf(12, 12)))
    assertTrue(buffer.offer(11, byteArrayOf(11))) // Evicts the farthest packet when full.
    assertEquals(10L to listOf<Byte>(10), buffer.poll()?.let { it.first to it.second?.toList() })
    assertEquals(11L to listOf<Byte>(11), buffer.poll()?.let { it.first to it.second?.toList() })
    assertEquals(12L to null, buffer.poll()?.let { it.first to it.second?.toList() })
  }
}
