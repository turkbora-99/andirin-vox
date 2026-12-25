package expo.modules.voxradio.network

import java.io.Closeable

/** Byte-preserving transport contract shared by LAN UDP and WAN packet relay implementations. */
interface RadioTransport : Closeable {
  val isReady: Boolean get() = true
  fun send(bytes: ByteArray)
}
