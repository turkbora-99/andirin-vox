package expo.modules.voxradio.audio

/** Native Opus/JNI adapter seam; packetization is 20 ms mono at 16 kHz. */
interface OpusCodec {
  fun encode(pcm16: ByteArray): ByteArray
  fun decode(frame: ByteArray): ByteArray
}

/** Debug/profile fallback. This transports raw PCM and is not bandwidth-efficient. */
class PassThroughOpusCodec : OpusCodec {
  override fun encode(pcm16: ByteArray): ByteArray = pcm16.copyOf()
  override fun decode(frame: ByteArray): ByteArray = frame.copyOf()

  companion object {
    const val SAMPLE_RATE = 16_000
    const val FRAME_DURATION_MS = 20
    const val FRAME_SAMPLES = SAMPLE_RATE * FRAME_DURATION_MS / 1_000
    const val FRAME_BYTES = FRAME_SAMPLES * 2
  }
}
