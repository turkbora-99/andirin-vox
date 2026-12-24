package expo.modules.voxradio.audio

import io.github.jaredmdobson.concentus.OpusApplication
import io.github.jaredmdobson.concentus.OpusDecoder
import io.github.jaredmdobson.concentus.OpusEncoder
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * Stateful Opus codec used only by a future WAN transport. LAN intentionally continues to use
 * [PassThroughOpusCodec] so its PCM16 packet bytes remain unchanged.
 */
class WanOpusCodec : OpusCodec {
  private val encoder = OpusEncoder(
    PassThroughOpusCodec.SAMPLE_RATE,
    CHANNELS,
    OpusApplication.OPUS_APPLICATION_VOIP,
  ).apply { setBitrate(BITRATE_BPS) }
  private val decoder = OpusDecoder(PassThroughOpusCodec.SAMPLE_RATE, CHANNELS)

  @Synchronized
  override fun encode(pcm16: ByteArray): ByteArray {
    require(pcm16.size == PassThroughOpusCodec.FRAME_BYTES) {
      "WAN Opus input must be exactly one 20 ms 16 kHz mono PCM16 frame"
    }
    val output = ByteArray(MAX_OPUS_PACKET_BYTES)
    val encodedBytes = encoder.encode(
      pcm16,
      0,
      PassThroughOpusCodec.FRAME_SAMPLES,
      output,
      0,
      output.size,
    )
    require(encodedBytes in 1..output.size) { "Opus encoder returned an invalid packet length" }
    return output.copyOf(encodedBytes)
  }

  @Synchronized
  override fun decode(frame: ByteArray): ByteArray {
    require(frame.isNotEmpty() && frame.size <= MAX_OPUS_PACKET_BYTES) {
      "WAN Opus packet length is invalid"
    }
    val pcm = ShortArray(PassThroughOpusCodec.FRAME_SAMPLES)
    val decodedSamples = decoder.decode(
      frame,
      0,
      frame.size,
      pcm,
      0,
      PassThroughOpusCodec.FRAME_SAMPLES,
      false,
    )
    require(decodedSamples == PassThroughOpusCodec.FRAME_SAMPLES) {
      "WAN Opus packet did not decode to one 20 ms frame"
    }
    val bytes = ByteBuffer.allocate(PassThroughOpusCodec.FRAME_BYTES).order(ByteOrder.LITTLE_ENDIAN)
    for (sample in pcm) bytes.putShort(sample)
    return bytes.array()
  }

  companion object {
    const val CHANNELS = 1
    const val BITRATE_BPS = 20_000
    const val MAX_OPUS_PACKET_BYTES = 1_275
  }
}
