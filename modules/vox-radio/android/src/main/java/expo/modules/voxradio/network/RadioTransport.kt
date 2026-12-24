package expo.modules.voxradio.network

import java.io.Closeable

/** Byte-preserving transport contract shared by LAN UDP and future WAN WebRTC implementations. */
interface RadioTransport : Closeable {
  fun send(bytes: ByteArray)
}
