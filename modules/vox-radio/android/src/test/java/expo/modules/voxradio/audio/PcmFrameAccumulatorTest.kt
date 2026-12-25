package expo.modules.voxradio.audio

import org.junit.jupiter.api.Assertions.assertArrayEquals
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test

class PcmFrameAccumulatorTest {
  @Test
  fun `waits for a complete frame across short reads`() {
    val accumulator = PcmFrameAccumulator(8)
    val first = byteArrayOf(1, 2, 3)
    val second = byteArrayOf(4, 5, 6, 7, 8)

    assertEquals(0, accumulator.append(first, first.size).size)
    val frames = accumulator.append(second, second.size)

    assertEquals(1, frames.size)
    assertArrayEquals(byteArrayOf(1, 2, 3, 4, 5, 6, 7, 8), frames.single())
  }

  @Test
  fun `splits multiple frames and carries trailing bytes without loss`() {
    val accumulator = PcmFrameAccumulator(4)
    val firstRead = byteArrayOf(0, 1, 2, 3, 4, 5)
    val secondRead = byteArrayOf(6, 7, 8, 9, 10)

    val firstFrames = accumulator.append(firstRead, firstRead.size)
    assertEquals(1, firstFrames.size)
    assertArrayEquals(byteArrayOf(0, 1, 2, 3), firstFrames.single())

    val secondFrames = accumulator.append(secondRead, secondRead.size)
    assertEquals(1, secondFrames.size)
    assertArrayEquals(byteArrayOf(4, 5, 6, 7), secondFrames.single())

    val finalFrame = accumulator.append(byteArrayOf(11), 1)
    assertEquals(1, finalFrame.size)
    assertArrayEquals(byteArrayOf(8, 9, 10, 11), finalFrame.single())
    assertEquals(0, accumulator.append(byteArrayOf(12, 13, 14), 3).size)
  }

  @Test
  fun `reset discards an incomplete frame`() {
    val accumulator = PcmFrameAccumulator(4)
    accumulator.append(byteArrayOf(1, 2), 2)
    accumulator.reset()

    assertEquals(0, accumulator.append(byteArrayOf(3, 4), 2).size)
    assertArrayEquals(byteArrayOf(5, 6, 7, 8), accumulator.append(byteArrayOf(5, 6, 7, 8), 4).single())
  }
}
