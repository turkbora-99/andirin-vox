package expo.modules.voxradio.network

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Build
import android.net.wifi.WifiManager
import expo.modules.voxradio.protocol.RadioProtocol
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
) : RadioTransport {
  private val appContext = context.applicationContext
  private val running = AtomicBoolean(false)
  @Volatile private var socket: MulticastSocket? = null
  @Volatile private var group: InetAddress? = null
  @Volatile private var selectedInterface: NetworkInterface? = null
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
      val route = resolveWifiMulticastRoute(created, wifi)
      selectedInterface = route.networkInterface
      created.networkInterface = route.networkInterface
      created.joinGroup(InetSocketAddress(destination, port), route.networkInterface)
      running.set(true)
      Thread(::receiveLoop, "andirinvox-udp-rx").apply { isDaemon = true; start() }
    } catch (error: Exception) {
      try { opened?.close() } catch (_: Exception) { }
      close()
      throw error
    }
  }

  private data class WifiRoute(val network: Network?, val networkInterface: NetworkInterface)

  private fun resolveWifiMulticastRoute(socket: MulticastSocket, wifi: WifiManager): WifiRoute {
    val manager = appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
    val activeNetwork = try { manager?.activeNetwork } catch (_: Exception) { null }
    val wifiAddress = try {
      val ip = wifi.connectionInfo.ipAddress
      if (ip == 0) null else InetAddress.getByAddress(byteArrayOf(
        (ip and 0xff).toByte(),
        (ip shr 8 and 0xff).toByte(),
        (ip shr 16 and 0xff).toByte(),
        (ip shr 24 and 0xff).toByte(),
      ))
    } catch (_: Exception) { null }

    val routes = mutableListOf<WifiRoute>()
    val networks = try { manager?.allNetworks?.toList().orEmpty() } catch (_: Exception) { emptyList() }
    networks.forEach { network ->
      val isWifi = try {
        manager?.getNetworkCapabilities(network)?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true
      } catch (_: Exception) { false }
      if (!isWifi) return@forEach
      val addresses = try { manager?.getLinkProperties(network)?.linkAddresses.orEmpty() } catch (_: Exception) { emptyList() }
      addresses.forEach addressLoop@{ linkAddress ->
        val networkInterface = try { NetworkInterface.getByInetAddress(linkAddress.address) } catch (_: Exception) { null }
        if (networkInterface == null || !isUsableMulticastInterface(networkInterface)) return@addressLoop
        if (routes.none { it.network == network && it.networkInterface.name == networkInterface.name }) {
          routes.add(WifiRoute(network, networkInterface))
        }
      }
    }

    if (routes.isNotEmpty()) {
      val candidates = routes.map { route ->
        WifiInterfaceCandidate(
          networkId = route.network.toString(),
          interfaceName = route.networkInterface.name,
          isDefaultNetwork = route.network == activeNetwork,
          matchesWifiAddress = wifiAddress?.let { address -> interfaceHasAddress(route.networkInterface, address) } == true,
        )
      }
      val selected = chooseWifiInterfaceCandidate(candidates)
        ?: throw IllegalStateException("Birden fazla Wi-Fi arayüzü var; etkin yerel ağ güvenle seçilemedi")
      val route = routes.first { it.network.toString() == selected.networkId && it.networkInterface.name == selected.interfaceName }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) route.network?.bindSocket(socket)
      return route
    }

    // Some local-only hotspot implementations do not expose LinkProperties. Use a name-based
    // fallback only when exactly one plausible Wi-Fi multicast interface exists.
    val fallbackInterfaces = try { NetworkInterface.getNetworkInterfaces()?.toList().orEmpty() } catch (_: Exception) { emptyList() }
    val fallbackCandidates = fallbackInterfaces
      .filter { isUsableMulticastInterface(it) && hasWifiInterfaceName(it.name) }
      .map { WifiInterfaceCandidate("fallback", it.name) }
    val fallback = chooseWifiInterfaceCandidate(fallbackCandidates)
      ?: throw IllegalStateException("Android etkin Wi-Fi/hotspot multicast arayüzü bulunamadı")
    val networkInterface = fallbackInterfaces.first { it.name == fallback.interfaceName }
    return WifiRoute(null, networkInterface)
  }

  private fun isUsableMulticastInterface(networkInterface: NetworkInterface): Boolean = try {
    networkInterface.isUp && networkInterface.supportsMulticast()
  } catch (_: Exception) { false }

  private fun hasWifiInterfaceName(name: String): Boolean {
    val normalized = name.lowercase()
    return normalized.startsWith("wlan") || normalized.startsWith("wifi") || normalized.startsWith("ap") || normalized.startsWith("swlan")
  }

  private fun interfaceHasAddress(networkInterface: NetworkInterface, address: InetAddress): Boolean = try {
    networkInterface.inetAddresses.toList().any { it.address.contentEquals(address.address) }
  } catch (_: Exception) { false }

  override fun send(bytes: ByteArray) {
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
    val interfaceUsed = selectedInterface
    socket = null
    group = null
    selectedInterface = null
    try {
      if (opened != null && address != null && !opened.isClosed) {
        if (interfaceUsed != null) opened.leaveGroup(InetSocketAddress(address, port), interfaceUsed)
        else opened.leaveGroup(address)
      }
    } catch (_: Exception) {
      // Socket is closed below even if the network dropped during leaveGroup.
    } finally {
      try { opened?.close() } catch (_: Exception) { }
      try { multicastLock?.takeIf { it.isHeld }?.release() } catch (_: Exception) { }
      multicastLock = null
    }
  }
}
