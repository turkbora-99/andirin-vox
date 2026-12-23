package expo.modules.voxradio.network

import android.content.Context
import android.net.wifi.WifiManager
import expo.modules.voxradio.protocol.RadioProtocol
import java.io.Closeable
import java.net.DatagramPacket
import java.net.InetAddress
import java.net.NetworkInterface
import java.net.InetSocketAddress
import java.net.MulticastSocket
import java.util.concurrent.atomic.AtomicBoolean

class UdpRadioTransport(
  context: Context,
  private val groupAddress: String,
  private val port: Int,
  private val onDatagram: (ByteArray) -> Unit,
  private val onFailure: (String) -> Unit,
) : Closeable {
  private val appContext = context.applicationContext
  private val running = AtomicBoolean(false)
  @Volatile private var socket: MulticastSocket? = null
  @Volatile private var group: InetAddress? = null
  private var multicastLock: WifiManager.MulticastLock? = null

  @Synchronized
  fun start() {
    if (running.get()) return
    require(port in 1..65535) { "UDP port must be between 1 and 65535" }
    val destination = InetAddress.getByName(groupAddress)
    require(destination.isMulticastAddress) { "Group address must be IPv4/IPv6 multicast" }
    val wifi = appContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
      ?: throw IllegalStateException("Wi-Fi multicast is unavailable")
    val lock = wifi.createMulticastLock("andirinvox-udp-multicast").apply { setReferenceCounted(false) }
    lock.acquire()
    multicastLock = lock
    var opened: MulticastSocket? = null
    try {
      val created = MulticastSocket(null)
      opened = created
      socket = created
      group = destination
      created.reuseAddress = true
      created.soTimeout = 250
      created.bind(InetSocketAddress(port))
      val wifiInterface = findWifiMulticastInterface()
      if (wifiInterface != null) {
        created.networkInterface = wifiInterface
        created.joinGroup(InetSocketAddress(destination, port), wifiInterface)
      } else {
        created.joinGroup(destination)
      }
      running.set(true)
      Thread(::receiveLoop, "andirinvox-udp-rx").apply { isDaemon = true; start() }
    } catch (error: Exception) {
      try { opened?.close() } catch (_: Exception) { }
      close()
      throw error
    }
  }

  private fun findWifiMulticastInterface(): NetworkInterface? {
    val interfaces = try {
      NetworkInterface.getNetworkInterfaces()?.toList().orEmpty()
    } catch (_: Exception) {
      emptyList()
    }
    return interfaces
      .asSequence()
      .filter { networkInterface ->
        try { networkInterface.isUp && networkInterface.supportsMulticast() } catch (_: Exception) { false }
      }
      .sortedBy { networkInterface ->
        val name = networkInterface.name.lowercase()
        if (name.startsWith("wlan") || name.startsWith("wifi") || name.startsWith("ap")) 0 else 1
      }
      .firstOrNull { networkInterface ->
        val name = networkInterface.name.lowercase()
        name.startsWith("wlan") || name.startsWith("wifi") || name.startsWith("ap") || name.startsWith("swlan")
      }
  }

  fun send(bytes: ByteArray) {
    require(bytes.size <= RadioProtocol.MAX_PACKET_BYTES) { "UDP frame exceeds maximum datagram size" }
    val opened = socket ?: throw IllegalStateException("UDP transport is not connected")
    val address = group ?: throw IllegalStateException("UDP multicast group is unavailable")
    opened.send(DatagramPacket(bytes, bytes.size, address, port))
  }

  private fun receiveLoop() {
    val buffer = ByteArray(RadioProtocol.MAX_PACKET_BYTES + 1)
    while (running.get()) {
      try {
        val datagram = DatagramPacket(buffer, buffer.size)
        socket?.receive(datagram)
        if (datagram.length in 1..RadioProtocol.MAX_PACKET_BYTES) {
          onDatagram(datagram.data.copyOfRange(datagram.offset, datagram.offset + datagram.length))
        }
      } catch (_: java.net.SocketTimeoutException) {
        // A short timeout lets close() stop the loop promptly and drives the speaker lease.
      } catch (error: Exception) {
        if (running.get()) onFailure(error.message ?: "UDP receive failed")
        break
      }
    }
  }

  @Synchronized
  override fun close() {
    running.set(false)
    val address = group
    val opened = socket
    socket = null
    group = null
    try {
      if (opened != null && address != null && !opened.isClosed) opened.leaveGroup(address)
    } catch (_: Exception) {
      // Socket is closed below even if the network dropped during leaveGroup.
    } finally {
      try { opened?.close() } catch (_: Exception) { }
      try { multicastLock?.takeIf { it.isHeld }?.release() } catch (_: Exception) { }
      multicastLock = null
    }
  }
}
