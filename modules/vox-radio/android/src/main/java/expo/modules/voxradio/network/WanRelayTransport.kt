package expo.modules.voxradio.network

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.URI
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.ThreadLocalRandom
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * TURN-free WAN transport using the backend's authenticated WSS binary relay.
 * Binary radio frames stay opaque to the signaling service and are never queued for offline delivery.
 */
class WanRelayTransport(
  context: Context,
  apiBaseUrl: String,
  group: String,
  port: Int,
  channel: Int,
  secret: ByteArray,
  private val onPacket: (ByteArray) -> Unit,
  private val onReadiness: (ready: Boolean, peerCount: Int, detail: String) -> Unit,
  private val onFailure: (String) -> Unit,
) : RadioTransport {
  private val appContext = context.applicationContext
  private val apiBase = WanWebRtcTransport.validateApiBaseUrl(apiBaseUrl, appContext)
  private val signalingUrl = websocketUrl(apiBase)
  private val roomIdentity = WanRoomIdentity.derive(secret, group, port, channel)
  private val peerId = UUID.randomUUID().toString().replace("-", "").lowercase().take(32)
  private val closed = AtomicBoolean(false)
  private val failed = AtomicBoolean(false)
  private val executor: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor { task ->
    Thread(task, "andirinvox-wan-relay").apply { isDaemon = true }
  }
  private val client = OkHttpClient.Builder()
    .connectTimeout(12, TimeUnit.SECONDS)
    .readTimeout(0, TimeUnit.MILLISECONDS)
    .writeTimeout(12, TimeUnit.SECONDS)
    .pingInterval(20, TimeUnit.SECONDS)
    .followRedirects(false)
    .followSslRedirects(false)
    .build()
  private val connectivityManager = appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
  private val networkCallback = object : ConnectivityManager.NetworkCallback() {
    override fun onAvailable(network: Network) {
      val networkKey = network.toString()
      post { onDefaultNetworkChanged(networkKey) }
    }

    override fun onLost(network: Network) {
      val networkKey = network.toString()
      post {
        if (defaultNetworkKey == networkKey) {
          defaultNetworkKey = null
          restartForNetworkChange()
        }
      }
    }
  }

  @Volatile private var webSocket: WebSocket? = null
  @Volatile private var ready = false
  @Volatile private var joined = false
  private val peerIds = linkedSetOf<String>() // Accessed only on executor.
  private var defaultNetworkKey: String? = null
  private var reconnectAttempt = 0
  private var reconnectTask: ScheduledFuture<*>? = null
  private var networkCallbackRegistered = false

  override val isReady: Boolean get() = ready && joined && !closed.get()

  init {
    require(peerId.length in 1..32) { "Generated WAN peer ID is invalid" }
  }

  fun start() {
    if (closed.get()) throw IllegalStateException("WAN relay transport is closed")
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && connectivityManager != null) {
        connectivityManager.registerDefaultNetworkCallback(networkCallback)
        networkCallbackRegistered = true
      }
    } catch (_: Exception) {
      // The socket still uses Android's default process network; reconnect backoff handles failures.
    }
    publishReadiness("WAN rölesi hazırlanıyor")
    post { connect() }
  }

  override fun send(bytes: ByteArray) {
    require(bytes.size in 1..MAX_PACKET_BYTES) { "WAN radio packet must be 1..$MAX_PACKET_BYTES bytes" }
    if (!isReady) throw IOException("WAN rölesi bağlı değil; paket gönderilmedi")
    val socket = webSocket ?: throw IOException("WAN signaling soketi kullanılamıyor")
    if (!socket.send(ByteString.of(*bytes.copyOf()))) {
      throw IOException("WAN paketi signaling soketine alınmadı")
    }
  }

  private fun connect() {
    if (closed.get() || failed.get()) return
    reconnectTask?.cancel(false)
    reconnectTask = null
    joined = false
    peerIds.clear()
    setReady(false, "WAN signaling bağlantısı kuruluyor")

    val request = Request.Builder().url(signalingUrl).build()
    val candidate = client.newWebSocket(request, object : WebSocketListener() {
      override fun onOpen(socket: WebSocket, response: Response) {
        post {
          if (webSocket !== socket || closed.get()) return@post
          val join = JSONObject()
            .put("type", "join")
            .put("roomId", roomIdentity.roomId)
            .put("peerId", peerId)
            .put("roomProof", roomIdentity.roomProof)
          if (!socket.send(join.toString())) handleSocketFailure(socket, "WAN oda katılımı gönderilemedi")
        }
      }

      override fun onMessage(socket: WebSocket, text: String) {
        post { if (webSocket === socket) handleSignal(socket, text) }
      }

      override fun onMessage(socket: WebSocket, bytes: ByteString) {
        val packet = bytes.toByteArray()
        post {
          if (webSocket !== socket || closed.get() || !joined) return@post
          if (packet.isEmpty() || packet.size > MAX_PACKET_BYTES) {
            fatal("WAN rölesinden sınır dışı paket alındı")
            return@post
          }
          onPacket(packet)
        }
      }

      override fun onFailure(socket: WebSocket, error: Throwable, response: Response?) {
        post {
          val status = response?.code
          if (webSocket !== socket || closed.get()) return@post
          if (status != null && status in 400..499 && status != 408 && status != 429) {
            val detail = when (status) {
              401, 403 -> "WAN rölesi erişim isteğini reddetti (HTTP $status); canlı servis erişimini kontrol edin."
              404 -> "WAN röle uç noktası bulunamadı (HTTP 404); backend sürümü/yayın yolu güncel değil."
              else -> "WAN röle bağlantısı sunucu tarafından reddedildi (HTTP $status)."
            }
            fatal(detail)
          } else {
            handleSocketFailure(socket, error.message ?: (status?.let { "WAN signaling HTTP $it" } ?: "WAN signaling bağlantısı kesildi"))
          }
        }
      }

      override fun onClosed(socket: WebSocket, code: Int, reason: String) {
        post { handleSocketFailure(socket, "WAN signaling bağlantısı kapandı") }
      }
    })
    webSocket = candidate
  }

  private fun handleSignal(socket: WebSocket, text: String) {
    if (closed.get()) return
    try {
      val message = JSONObject(text)
      val type = message.optString("type")
      val roomId = if (message.has("roomId")) message.optString("roomId") else null
      if (!WanRelaySignalGate.shouldProcess(type, roomId, roomIdentity.roomId)) return
      when (type) {
        "joined" -> {
          if (message.optString("peerId") != peerId || joined) return
          if (message.optString("relayProtocol") != RELAY_PROTOCOL || message.optInt("maxPacketBytes", 0) < MAX_PACKET_BYTES) {
            fatal("WAN backend eski sürümde; binary relay desteği yok. Backend güncellenmeli.")
            return
          }
          val peers = readPeerIds(message.optJSONArray("peers"))
          if (peers.size > MAX_REMOTE_PEERS) {
            fatal("WAN odasında izin verilenden fazla eş var")
            return
          }
          joined = true
          peerIds.clear()
          peerIds.addAll(peers)
          reconnectAttempt = 0
          publishReadiness(if (peerIds.isEmpty()) "WAN rölesi hazır; eş istasyonu bekleniyor" else "WAN eş istasyonları doğrulanıyor")
        }
        "peer-joined" -> {
          if (!joined) return
          val remote = message.optString("peerId")
          if (remote.isNotBlank() && remote != peerId) {
            peerIds.add(remote)
            if (peerIds.size > MAX_REMOTE_PEERS) {
              fatal("WAN odasında izin verilenden fazla eş var")
              return
            }
            publishReadiness("WAN eş istasyonları doğrulanıyor")
          }
        }
        "peer-left" -> {
          if (!joined) return
          peerIds.remove(message.optString("peerId"))
          publishReadiness("WAN rölesi hazır; eş istasyonu bekleniyor")
        }
        "error" -> {
          val code = message.optString("error", "signaling_error")
          if (code == "room_full") fatal("WAN kanalı dolu; başka bir kanala geçin")
          else if (code == "peer_exists") handleSocketFailure(socket, "WAN eski bağlantının kapanmasını bekliyor; otomatik tekrar denenecek")
          else fatal("WAN oda katılımı reddedildi ($code)")
        }
      }
    } catch (error: Exception) {
      fatal(error.message ?: "WAN signaling yanıtı geçersiz")
    }
  }

  private fun readPeerIds(array: JSONArray?): Set<String> {
    if (array == null) return emptySet()
    val result = linkedSetOf<String>()
    for (index in 0 until array.length()) {
      val value = array.opt(index)
      val id = when (value) {
        is String -> value
        is JSONObject -> value.optString("peerId")
        else -> ""
      }
      if (id.isNotBlank() && id != peerId) result.add(id)
    }
    return result
  }

  private fun onDefaultNetworkChanged(networkKey: String) {
    if (closed.get() || networkKey == defaultNetworkKey) return
    defaultNetworkKey = networkKey
    restartForNetworkChange()
  }

  private fun restartForNetworkChange() {
    if (closed.get() || failed.get()) return
    reconnectTask?.cancel(false)
    reconnectTask = null
    reconnectAttempt = 0
    val previous = webSocket
    webSocket = null
    joined = false
    peerIds.clear()
    setReady(false, "Ağ değişti; WAN yeniden bağlanıyor")
    try { previous?.cancel() } catch (_: Exception) { }
    reconnectTask = executor.schedule({
      reconnectTask = null
      connect()
    }, NETWORK_CHANGE_SETTLE_MS, TimeUnit.MILLISECONDS)
  }

  private fun handleSocketFailure(socket: WebSocket, detail: String) {
    if (closed.get() || failed.get() || webSocket !== socket) return
    webSocket = null
    joined = false
    peerIds.clear()
    setReady(false, "WAN yeniden bağlanıyor")
    scheduleReconnect(detail)
  }

  private fun scheduleReconnect(detail: String) {
    if (closed.get() || failed.get() || reconnectTask != null) return
    val exponent = reconnectAttempt.coerceAtMost(5)
    val baseDelay = minOf(MAX_RECONNECT_DELAY_MS, INITIAL_RECONNECT_DELAY_MS * (1L shl exponent))
    reconnectAttempt += 1
    val jitter = ThreadLocalRandom.current().nextLong(0, (baseDelay / 4).coerceAtLeast(1))
    setReady(false, "WAN yeniden bağlanıyor · ${detail.take(90)}")
    reconnectTask = executor.schedule({
      reconnectTask = null
      connect()
    }, baseDelay + jitter, TimeUnit.MILLISECONDS)
  }

  private fun publishReadiness(detail: String) {
    val isPeerReady = joined && peerIds.isNotEmpty()
    ready = isPeerReady
    val status = when {
      !joined -> detail
      peerIds.isEmpty() -> "WAN rölesi hazır; eş istasyonu bekleniyor"
      else -> "WAN hazır · WSS/Opus/16000/1/20ms"
    }
    onReadiness(isPeerReady, peerIds.size, status)
  }

  private fun setReady(value: Boolean, detail: String) {
    ready = value
    onReadiness(value, peerIds.size, detail)
  }

  private fun fatal(detail: String) {
    if (closed.get() || !failed.compareAndSet(false, true)) return
    ready = false
    onReadiness(false, peerIds.size, detail)
    onFailure(detail)
    close()
  }

  private fun post(action: () -> Unit) {
    if (closed.get()) return
    try { executor.execute { if (!closed.get()) action() } } catch (_: java.util.concurrent.RejectedExecutionException) { }
  }

  override fun close() {
    if (!closed.compareAndSet(false, true)) return
    if (networkCallbackRegistered) {
      try { connectivityManager?.unregisterNetworkCallback(networkCallback) } catch (_: Exception) { }
      networkCallbackRegistered = false
    }
    ready = false
    try {
      executor.execute {
        reconnectTask?.cancel(true)
        reconnectTask = null
        val socket = webSocket
        webSocket = null
        joined = false
        peerIds.clear()
        try { socket?.close(1000, "session closed") } catch (_: Exception) { }
        try { client.dispatcher.cancelAll() } catch (_: Exception) { }
        try { client.connectionPool.evictAll() } catch (_: Exception) { }
        try { client.dispatcher.executorService.shutdownNow() } catch (_: Exception) { }
        executor.shutdown()
      }
    } catch (_: Exception) {
      try { webSocket?.cancel() } catch (_: Exception) { }
      try { client.dispatcher.executorService.shutdownNow() } catch (_: Exception) { }
      try { executor.shutdownNow() } catch (_: Exception) { }
    }
  }

  companion object {
    const val RELAY_PROTOCOL = "andirinvox-radio-packet-v1"
    const val MAX_PACKET_BYTES = 1_200
    const val MAX_REMOTE_PEERS = 7
    private const val NETWORK_CHANGE_SETTLE_MS = 450L
    private const val INITIAL_RECONNECT_DELAY_MS = 1_000L
    private const val MAX_RECONNECT_DELAY_MS = 30_000L

    private fun websocketUrl(base: String): String {
      val uri = URI(base)
      val scheme = if (uri.scheme.equals("https", true)) "wss" else "ws"
      val authority = buildString {
        append(uri.host)
        if (uri.port >= 0) append(":${uri.port}")
      }
      return "$scheme://$authority/api/wan-signaling"
    }
  }
}
