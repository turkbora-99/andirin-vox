package expo.modules.voxradio

import android.content.Context
import android.content.Intent
import android.app.ActivityManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Build
import androidx.core.content.ContextCompat
import expo.modules.voxradio.ptt.PttForegroundService
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.voxradio.network.WanWebRtcTransport
import org.json.JSONObject

class VoxRadioModule : Module() {
  private val eventListener: (String, Map<String, Any?>) -> Unit = { name, payload -> sendEvent(name, payload) }
  private var connectivityManager: ConnectivityManager? = null
  private var networkCallback: ConnectivityManager.NetworkCallback? = null
  private var webRtcAvailable = false

  override fun definition() = ModuleDefinition {
    Name("VoxRadio")
    Events("onStatus", "onMessage", "onLocation", "onLiveLocation", "onLocalLiveLocation", "onLocationSharingStatus", "onAudioLevel", "onStations", "onHotspotStatus", "onWifiStatus", "onNetworkStatus")

    OnCreate {
      RadioEventHub.add(eventListener)
      val context = appContext.reactContext
      val manager = context?.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
      connectivityManager = manager
      // Do not initialize WebRTC/JNI while the app is opening; LAN must not depend on WebRTC startup.
      webRtcAvailable = context?.let { WanWebRtcTransport.isApiPackaged(it) } == true
      if (manager != null) {
        val callback = object : ConnectivityManager.NetworkCallback() {
          override fun onAvailable(network: Network) = emitNetworkStatus()
          override fun onLost(network: Network) = emitNetworkStatus()
          override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) = emitNetworkStatus()
        }
        networkCallback = callback
        try {
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) manager.registerDefaultNetworkCallback(callback)
        } catch (_: Exception) { }
        emitNetworkStatus()
      }
    }
    OnDestroy {
      networkCallback?.let { callback -> try { connectivityManager?.unregisterNetworkCallback(callback) } catch (_: Exception) { } }
      networkCallback = null
      connectivityManager = null
      webRtcAvailable = false
      RadioEventHub.remove(eventListener)
    }

    AsyncFunction("startLocalHotspot") { promise: Promise ->
      val context = appContext.reactContext
      if (context == null) {
        promise.reject("E_CONTEXT", "Android context is unavailable", null)
      } else {
        LocalHotspotController.start(context) { snapshot, error ->
          if (snapshot != null) promise.resolve(snapshot.asMap())
          else promise.reject("E_HOTSPOT", error ?: "Yerel hotspot başlatılamadı", null)
          emitWifiStatus()
        }
      }
    }
    Function("stopLocalHotspot") { LocalHotspotController.stop().asMap().also { emitWifiStatus() } }
    Function("getWifiStatus") { wifiStatus() }
    Function("getNetworkStatus") { networkStatus() }

    AsyncFunction("startSession") { group: String, port: Int, channel: Int, secret: String, senderId: String, senderName: String, encryptionEnabled: Boolean ->
      val normalizedSenderId = senderId.trim()
      require(channel in 1..15) { "Channel must be 1..15" }
      require(port in 1024..65535) { "Port must be 1024..65535" }
      val octets = group.split(".").map { it.toIntOrNull() }
      require(octets.size == 4 && octets.all { it != null && it in 0..255 } && octets[0]!! in 224..239) { "Group must be an IPv4 multicast address" }
      require(secret.toByteArray(Charsets.UTF_8).size >= 32) { "Channel key must contain at least 32 UTF-8 bytes" }
      require(normalizedSenderId.isNotEmpty() && normalizedSenderId.toByteArray(Charsets.UTF_8).size in 1..32) { "Station ID must contain 1..32 UTF-8 bytes" }
      val context = appContext.reactContext ?: throw IllegalStateException("Android context is unavailable")
      val intent = Intent(context, PttForegroundService::class.java).apply {
        action = PttForegroundService.ACTION_START
        putExtra(PttForegroundService.EXTRA_GROUP, group)
        putExtra(PttForegroundService.EXTRA_PORT, port)
        putExtra(PttForegroundService.EXTRA_CHANNEL, channel)
        putExtra(PttForegroundService.EXTRA_SECRET, secret)
        putExtra(PttForegroundService.EXTRA_SENDER_ID, normalizedSenderId)
        putExtra(PttForegroundService.EXTRA_SENDER_NAME, senderName)
        putExtra(PttForegroundService.EXTRA_ENCRYPTION, encryptionEnabled)
        putExtra(PttForegroundService.EXTRA_NETWORK_MODE, "LAN")
      }
      ContextCompat.startForegroundService(context, intent)
      true
    }

    Function("getTransportCapabilities") { mapOf("wanRelay" to true, "webRtc" to webRtcAvailable) }
    AsyncFunction("startWanSession") { group: String, port: Int, channel: Int, secret: String, senderId: String, senderName: String, encryptionEnabled: Boolean, transportOptionsJson: String ->
      val transportOptions = JSONObject(transportOptionsJson)
      val networkMode = transportOptions.optString("networkMode", "")
      val apiBaseUrl = transportOptions.optString("apiBaseUrl", "")
      require(networkMode == "WAN" || networkMode == "HYBRID") { "WAN relay session requires WAN or HYBRID network mode" }
      require(encryptionEnabled) { "AES-GCM encryption is mandatory for WAN and HYBRID" }
      require(channel in 1..15) { "Channel must be 1..15" }
      require(port in 1024..65535) { "Port must be 1024..65535" }
      val octets = group.split(".").map { it.toIntOrNull() }
      require(octets.size == 4 && octets.all { it != null && it in 0..255 } && octets[0]!! in 224..239) { "Group must be an IPv4 multicast address" }
      require(secret.toByteArray(Charsets.UTF_8).size >= 32) { "Channel key must contain at least 32 UTF-8 bytes" }
      val normalizedSenderId = senderId.trim()
      require(normalizedSenderId.isNotEmpty() && normalizedSenderId.toByteArray(Charsets.UTF_8).size in 1..32) { "Station ID must contain 1..32 UTF-8 bytes" }
      val context = appContext.reactContext ?: throw IllegalStateException("Android context is unavailable")
      WanWebRtcTransport.validateApiBaseUrl(apiBaseUrl, context)
      val intent = Intent(context, PttForegroundService::class.java).apply {
        action = PttForegroundService.ACTION_START
        putExtra(PttForegroundService.EXTRA_GROUP, group)
        putExtra(PttForegroundService.EXTRA_PORT, port)
        putExtra(PttForegroundService.EXTRA_CHANNEL, channel)
        putExtra(PttForegroundService.EXTRA_SECRET, secret)
        putExtra(PttForegroundService.EXTRA_SENDER_ID, normalizedSenderId)
        putExtra(PttForegroundService.EXTRA_SENDER_NAME, senderName)
        putExtra(PttForegroundService.EXTRA_ENCRYPTION, true)
        putExtra(PttForegroundService.EXTRA_NETWORK_MODE, networkMode)
        putExtra(PttForegroundService.EXTRA_API_BASE_URL, apiBaseUrl)
      }
      ContextCompat.startForegroundService(context, intent)
      true
    }
    AsyncFunction("startWebRtcSession") { group: String, port: Int, channel: Int, secret: String, senderId: String, senderName: String, encryptionEnabled: Boolean, transportOptionsJson: String ->
      val transportOptions = JSONObject(transportOptionsJson)
      val networkMode = transportOptions.optString("networkMode", "")
      val apiBaseUrl = transportOptions.optString("apiBaseUrl", "")
      require(networkMode == "WAN" || networkMode == "HYBRID") { "WebRTC session requires WAN or HYBRID network mode" }
      if (networkMode == "WAN") require(webRtcAvailable) { "WAN WebRTC runtime could not be initialized on this device" }
      require(encryptionEnabled) { "AES-GCM encryption is mandatory for WAN and HYBRID" }
      require(channel in 1..15) { "Channel must be 1..15" }
      require(port in 1024..65535) { "Port must be 1024..65535" }
      val octets = group.split(".").map { it.toIntOrNull() }
      require(octets.size == 4 && octets.all { it != null && it in 0..255 } && octets[0]!! in 224..239) { "Group must be an IPv4 multicast address" }
      require(secret.toByteArray(Charsets.UTF_8).size >= 32) { "Channel key must contain at least 32 UTF-8 bytes" }
      val normalizedSenderId = senderId.trim()
      require(normalizedSenderId.isNotEmpty() && normalizedSenderId.toByteArray(Charsets.UTF_8).size in 1..32) { "Station ID must contain 1..32 UTF-8 bytes" }
      val context = appContext.reactContext ?: throw IllegalStateException("Android context is unavailable")
      if (networkMode == "WAN") WanWebRtcTransport.validateApiBaseUrl(apiBaseUrl, context)
      val intent = Intent(context, PttForegroundService::class.java).apply {
        action = PttForegroundService.ACTION_START
        putExtra(PttForegroundService.EXTRA_GROUP, group)
        putExtra(PttForegroundService.EXTRA_PORT, port)
        putExtra(PttForegroundService.EXTRA_CHANNEL, channel)
        putExtra(PttForegroundService.EXTRA_SECRET, secret)
        putExtra(PttForegroundService.EXTRA_SENDER_ID, normalizedSenderId)
        putExtra(PttForegroundService.EXTRA_SENDER_NAME, senderName)
        putExtra(PttForegroundService.EXTRA_ENCRYPTION, encryptionEnabled)
        putExtra(PttForegroundService.EXTRA_NETWORK_MODE, networkMode)
        putExtra(PttForegroundService.EXTRA_API_BASE_URL, apiBaseUrl)
      }
      ContextCompat.startForegroundService(context, intent)
      true
    }

    Function("pressToTalk") { sendServiceAction(PttForegroundService.ACTION_PTT_DOWN) }
    Function("releaseToTalk") { sendServiceAction(PttForegroundService.ACTION_PTT_UP) }
    Function("sendText") { text: String ->
      require(text.toByteArray(Charsets.UTF_8).size in 1..512) { "Message must be 1..512 UTF-8 bytes" }
      if (!RadioRuntimeState.transportReady) return@Function false
      sendServiceAction(PttForegroundService.ACTION_SEND_TEXT, mapOf(PttForegroundService.EXTRA_TEXT to text))
      true
    }
    Function("sendLocation") { latitude: Double, longitude: Double, accuracyM: Double, altitudeM: Double ->
      if (!RadioRuntimeState.transportReady) return@Function false
      sendServiceAction(PttForegroundService.ACTION_SEND_LOCATION, mapOf(
        PttForegroundService.EXTRA_LATITUDE to latitude,
        PttForegroundService.EXTRA_LONGITUDE to longitude,
        PttForegroundService.EXTRA_ACCURACY to accuracyM,
        PttForegroundService.EXTRA_ALTITUDE to altitudeM,
      ))
      true
    }
    Function("startLiveLocation") { sendServiceAction(PttForegroundService.ACTION_LIVE_LOCATION_START) }
    Function("stopLiveLocation") { sendServiceAction(PttForegroundService.ACTION_LIVE_LOCATION_STOP) }
    Function("stopSession") { sendServiceAction(PttForegroundService.ACTION_STOP) }
    Function("getStatus") { mapOf(
      "state" to RadioRuntimeState.status,
      "speakerId" to RadioRuntimeState.activeSpeakerId,
      "speakerName" to RadioRuntimeState.activeSpeakerName,
    ) }
  }

  private fun wifiStatus(): Map<String, Any?> {
    val status = networkStatus()
    val hotspot = LocalHotspotController.current()
    return mapOf("wifiConnected" to status["wifiConnected"], "hotspotActive" to hotspot.active, "localNetworkAvailable" to (status["wifiConnected"] == true || hotspot.active))
  }

  private fun networkStatus(): Map<String, Any?> {
    val manager = connectivityManager
    val network = try { manager?.activeNetwork } catch (_: SecurityException) { null }
    val capabilities = try { if (network == null) null else manager?.getNetworkCapabilities(network) } catch (_: SecurityException) { null }
    val wifiConnected = capabilities?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true
    val networkType = when {
      network == null -> "NONE"
      capabilities == null -> "UNKNOWN"
      capabilities.hasTransport(NetworkCapabilities.TRANSPORT_VPN) -> "VPN"
      capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "WIFI"
      capabilities.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "MOBILE"
      capabilities.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ETHERNET"
      else -> "OTHER"
    }
    val internetValidated = capabilities?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) == true
    val restrictStatus = try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) manager?.restrictBackgroundStatus
        ?: ConnectivityManager.RESTRICT_BACKGROUND_STATUS_DISABLED
      else ConnectivityManager.RESTRICT_BACKGROUND_STATUS_DISABLED
    } catch (_: Exception) { ConnectivityManager.RESTRICT_BACKGROUND_STATUS_DISABLED }
    val dataSaverEnabled = restrictStatus == ConnectivityManager.RESTRICT_BACKGROUND_STATUS_ENABLED ||
      restrictStatus == ConnectivityManager.RESTRICT_BACKGROUND_STATUS_WHITELISTED
    val dataSaverWhitelisted = restrictStatus == ConnectivityManager.RESTRICT_BACKGROUND_STATUS_WHITELISTED
    val appBackgroundRestricted = try {
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.P &&
        (appContext.reactContext?.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager)?.isBackgroundRestricted == true
    } catch (_: Exception) { false }
    val hotspot = LocalHotspotController.current()
    val metered = try { manager?.isActiveNetworkMetered == true } catch (_: Exception) { false }
    return mapOf(
      "wifiConnected" to wifiConnected,
      "hotspotActive" to hotspot.active,
      "localNetworkAvailable" to (wifiConnected || hotspot.active),
      "networkType" to networkType,
      "internetValidated" to internetValidated,
      "metered" to metered,
      "dataSaverEnabled" to dataSaverEnabled,
      "dataSaverWhitelisted" to dataSaverWhitelisted,
      "backgroundRestricted" to (appBackgroundRestricted || restrictStatus == ConnectivityManager.RESTRICT_BACKGROUND_STATUS_ENABLED),
    )
  }

  private fun emitNetworkStatus() {
    RadioEventHub.emit("onNetworkStatus", networkStatus())
    RadioEventHub.emit("onWifiStatus", wifiStatus())
  }

  private fun emitWifiStatus() = emitNetworkStatus()

  private fun sendServiceAction(action: String, extras: Map<String, Any> = emptyMap()) {
    val context = appContext.reactContext ?: return
    val intent = Intent(context, PttForegroundService::class.java).apply {
      this.action = action
      extras.forEach { (key, value) ->
        when (value) {
          is String -> putExtra(key, value)
          is Double -> putExtra(key, value)
          is Int -> putExtra(key, value)
        }
      }
    }
    context.startService(intent)
  }
}
