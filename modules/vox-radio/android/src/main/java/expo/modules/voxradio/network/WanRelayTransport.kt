package expo.modules.voxradio.network

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.util.Base64
import java.io.IOException
import java.net.Proxy
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.ThreadLocalRandom
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Dns
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import org.json.JSONArray
import org.json.JSONObject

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
  private val onReadiness: (WanConnectionStatus) -> Unit,
  private val onFailure: (String) -> Unit,
) : RadioTransport {
  private val appContext = context.applicationContext
  private val apiBase = WanWebRtcTransport.validateApiBaseUrl(apiBaseUrl, appContext)
  private val signalingUrl = websocketUrl(apiBase)
  private val roomIdentity = WanRoomIdentity.derive(secret, group, port, channel)
  private val peerIdGenerator = WanPeerIdGenerator()
  private val closed = AtomicBoolean(false)
  private val failed = AtomicBoolean(false)
  private val connectivityManager = appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
  @Volatile private var activeNetwork: Network? = null
  @Volatile private var clientNetworkKey: String? = null
  @Volatile private var clientUsesDirectProxy = false
  @Volatile private var client: OkHttpClient = buildClient(null, bypassProxy = false)
  private var httpClient: OkHttpClient? = null
  private val executor: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor { task ->
    Thread(task, "andirinvox-wan-relay").apply { isDaemon = true }
  }
  private val networkCallback = object : ConnectivityManager.NetworkCallback() {
    override fun onAvailable(network: Network) {
      post { onDefaultNetworkChanged(network) }
    }

    override fun onLost(network: Network) {
      post { onDefaultNetworkLost(network) }
    }
  }

  @Volatile private var webSocket: WebSocket? = null
  @Volatile private var ready = false
  @Volatile private var joined = false
  private val peerIds = linkedSetOf<String>() // Accessed only on executor.
  @Volatile private var httpsPollingActive = false
  private var httpSessionGeneration = 0L
  private var httpPeerId: String? = null
  private var httpSessionToken: String? = null
  private var pollCall: Call? = null
  private val httpCalls = linkedSetOf<Call>()
  private val pendingPackets = java.util.ArrayDeque<ByteArray>()
  private var packetFlushTask: ScheduledFuture<*>? = null
  private var defaultNetworkKey: String? = null
  private var hasObservedDefaultNetwork = false
  private var reconnectAttempt = 0
  private var reconnectTask: ScheduledFuture<*>? = null
  private var networkCallbackRegistered = false

  override val isReady: Boolean get() = ready && joined && !closed.get()

  fun start() {
    if (closed.get()) throw IllegalStateException("WAN relay transport is closed")
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && connectivityManager != null) {
        // Snapshot before registration. Android immediately reports the current default network
        // through onAvailable; treating that first callback as a transition can cancel connect().
        try {
          val active = connectivityManager.activeNetwork
          if (active != null) {
            defaultNetworkKey = active.toString()
            activeNetwork = active
            hasObservedDefaultNetwork = true
            replaceClientForNetwork(active)
          }
        } catch (_: Exception) {
          // If the snapshot is unavailable, onDefaultNetworkChanged treats the first callback as initialization.
        }
        connectivityManager.registerDefaultNetworkCallback(networkCallback)
        networkCallbackRegistered = true
      }
    } catch (_: Exception) {
      // The socket still uses Android's default process network; reconnect backoff handles failures.
    }
    publishStatus(WanConnectionPhase.PREPARING, "WAN rölesi hazırlanıyor")
    post { connect() }
  }

  override fun send(bytes: ByteArray) {
    require(bytes.size in 1..MAX_PACKET_BYTES) { "WAN radio packet must be 1..$MAX_PACKET_BYTES bytes" }
    if (!isReady) throw IOException("WAN rölesi bağlı değil; paket gönderilmedi")
    if (!httpsPollingActive) {
      val socket = webSocket ?: throw IOException("WAN signaling soketi kullanılamıyor")
      if (!socket.send(ByteString.of(*bytes.copyOf()))) throw IOException("WAN paketi signaling soketine alınmadı")
      return
    }
    val packet = bytes.copyOf()
    try {
      executor.execute {
        if (closed.get() || !httpsPollingActive || !isReady) return@execute
        if (pendingPackets.size >= MAX_PENDING_HTTP_PACKETS) pendingPackets.removeFirst()
        pendingPackets.addLast(packet)
        if (pendingPackets.size >= MAX_HTTP_BATCH_PACKETS) flushPendingPackets() else schedulePacketFlush()
      }
    } catch (_: java.util.concurrent.RejectedExecutionException) {
      throw IOException("WAN rölesi bağlı değil; paket gönderilmedi")
    }
  }

  private fun connect() {
    if (closed.get() || failed.get()) return
    reconnectTask?.cancel(false)
    reconnectTask = null
    if (httpsPollingActive) {
      startHttpSession()
      return
    }
    joined = false
    peerIds.clear()
    ready = false

    // A server may still be cleaning up an older socket after a mobile-network loss. Each
    // handshake gets a distinct temporary peer ID so a stale session cannot block rejoin.
    val connectionPeerId = peerIdGenerator.next()
    publishStatus(WanConnectionPhase.CONNECTING, "WSS bağlantısı kuruluyor")

    val request = Request.Builder().url(signalingUrl).build()
    val connectionClient = client
    val candidate = connectionClient.newWebSocket(request, object : WebSocketListener() {
      override fun onOpen(socket: WebSocket, response: Response) {
        post {
          if (webSocket !== socket || closed.get()) return@post
          publishStatus(WanConnectionPhase.JOINING, "WSS açık; güvenli odaya katılım gönderiliyor")
          val join = JSONObject()
            .put("type", "join")
            .put("roomId", roomIdentity.roomId)
            .put("peerId", connectionPeerId)
            .put("roomProof", roomIdentity.roomProof)
          if (!socket.send(join.toString())) {
            handleSocketFailure(socket, "WAN oda katılımı gönderilemedi", "JoinSendFailed")
          }
        }
      }

      override fun onMessage(socket: WebSocket, text: String) {
        post { if (webSocket === socket) handleSignal(socket, text, connectionPeerId) }
      }

      override fun onMessage(socket: WebSocket, bytes: ByteString) {
        val packet = bytes.toByteArray()
        post {
          if (webSocket !== socket || closed.get() || !joined) return@post
          if (packet.isEmpty() || packet.size > MAX_PACKET_BYTES) {
            fatal("WAN rölesinden sınır dışı paket alındı", "InvalidRelayPacket")
            return@post
          }
          onPacket(packet)
        }
      }

      override fun onFailure(socket: WebSocket, error: Throwable, response: Response?) {
        post {
          val status = response?.code
          if (webSocket !== socket || closed.get()) return@post
          val failure = classifyWanFailure(error, status)
          val retryNetwork = activeNetwork
          val boundToActiveNetwork = retryNetwork?.toString() == clientNetworkKey
          val directRetryEligible = shouldRetryDirectRouteBeforeHttpsPolling(
            isBoundToActiveNetwork = boundToActiveNetwork,
            alreadyUsingDirectSocket = clientUsesDirectProxy,
            errorCode = failure.errorCode,
          ) && retryNetwork != null
          if (status != null && status in 400..499 && status != 408 && status != 429) {
            val detail = when (status) {
              401, 403 -> "WAN rölesi erişimi reddedildi (HTTP $status)."
              404 -> "WAN röle uç noktası bulunamadı (HTTP 404); sunucu yayın yolunu kontrol edin."
              else -> "WAN signaling el sıkışması reddedildi (HTTP $status)."
            }
            fatal(detail, failure.errorClass, httpStatus = status, errorCode = failure.errorCode)
          } else if (directRetryEligible) {
            // A system proxy may belong to a different network than this Network.socketFactory.
            // Retry once without implicit proxy selection, still pinned to this Android Network.
            replaceClientForNetwork(retryNetwork, bypassProxy = true)
            handleSocketFailure(
              socket,
              "WSS geçici socket hatası; aktif ağda sistem proxy'siz doğrudan rota yeniden deneniyor",
              failure.errorClass,
              httpStatus = status,
              errorCode = "DIRECT_ROUTE_RETRY",
            )
          } else if (shouldFallbackToHttpsPolling(
              errorCode = failure.errorCode,
              directRetryEligible = directRetryEligible,
              directRetryAlreadySelected = clientUsesDirectProxy,
            )) {
            enterHttpsPolling(socket, failure)
          } else {
            handleSocketFailure(socket, failure.detail, failure.errorClass, httpStatus = status, errorCode = failure.errorCode)
          }
        }
      }

      override fun onClosed(socket: WebSocket, code: Int, reason: String) {
        post {
          handleSocketFailure(
            socket,
            "WSS bağlantısı kapandı (close code $code)",
            errorClass = "WebSocketClosed",
            closeCode = code,
            errorCode = "WSS_CLOSED",
          )
        }
      }
    })
    webSocket = candidate
  }

  private fun enterHttpsPolling(socket: WebSocket, failure: WanFailureInfo) {
    if (closed.get() || webSocket !== socket) return
    webSocket = null
    try { socket.cancel() } catch (_: Exception) { }
    joined = false
    ready = false
    peerIds.clear()
    pendingPackets.clear()
    httpsPollingActive = true
    publishStatus(
      WanConnectionPhase.RETRYING,
      "WSS ${failure.errorCode}; HTTPS polling fallback başlatılıyor",
      errorClass = failure.errorClass,
      errorCode = "HTTPS_POLLING_PENDING",
    )
    startHttpSession()
  }

  private fun startHttpSession() {
    if (closed.get() || failed.get() || !httpsPollingActive) return
    cancelHttpCalls()
    closeHttpClient()
    httpSessionGeneration += 1
    val generation = httpSessionGeneration
    val peerId = peerIdGenerator.next()
    httpPeerId = peerId
    httpSessionToken = null
    pollCall = null
    joined = false
    ready = false
    peerIds.clear()
    pendingPackets.clear()
    packetFlushTask?.cancel(false)
    packetFlushTask = null
    httpClient = buildClient(activeNetwork, bypassProxy = clientUsesDirectProxy, readTimeoutMillis = HTTP_READ_TIMEOUT_MS)
    publishHttpStatus(WanConnectionPhase.JOINING, "HTTPS polling rölesine güvenli katılım gönderiliyor")
    val join = JSONObject()
      .put("type", "join")
      .put("roomId", roomIdentity.roomId)
      .put("peerId", peerId)
      .put("roomProof", roomIdentity.roomProof)
    enqueueHttpJson(join, token = null, generation = generation) { status, text ->
      if (status == null) {
        handleHttpSessionFailure("HTTPS polling katılım bağlantısı kesildi", "HttpsPollingError")
      } else if (status !in 200..299) {
        handleHttpStatusFailure("HTTPS polling oda katılımı başarısız", status)
      } else {
        try {
          val message = JSONObject(text.orEmpty())
          val token = message.optString("sessionToken")
          if (message.optString("type") != "joined" || message.optString("roomId") != roomIdentity.roomId ||
            message.optString("peerId") != peerId || message.optString("relayProtocol") != RELAY_PROTOCOL ||
            message.optInt("maxPacketBytes", 0) != MAX_PACKET_BYTES || !token.matches(SESSION_TOKEN_PATTERN)) {
            fatal("HTTPS polling sunucusunun katılım yanıtı geçersiz", "InvalidRelayJoin", errorCode = "INVALID_JOIN_RESPONSE")
            return@enqueueHttpJson
          }
          val peers = readPeerIds(message.optJSONArray("peers"), peerId)
          if (peers.size > MAX_REMOTE_PEERS) {
            fatal("WAN odasında izin verilenden fazla eş var", "RoomPeerLimit", errorCode = "ROOM_FULL")
            return@enqueueHttpJson
          }
          httpSessionToken = token
          joined = true
          peerIds.clear()
          peerIds.addAll(peers)
          reconnectAttempt = 0
          publishHttpPeerStatus()
          startLongPoll(generation)
        } catch (_: Exception) {
          fatal("HTTPS polling katılım yanıtı çözümlenemedi", "InvalidRelayJoin", errorCode = "INVALID_JOIN_RESPONSE")
        }
      }
    }
  }

  private fun startLongPoll(generation: Long) {
    if (closed.get() || !httpsPollingActive || generation != httpSessionGeneration || !joined || pollCall != null) return
    val peerId = httpPeerId ?: return
    val poll = JSONObject().put("type", "poll").put("roomId", roomIdentity.roomId).put("peerId", peerId)
    enqueueHttpJson(poll, httpSessionToken, generation, isPoll = true) { status, text ->
      if (status == null) {
        handleHttpSessionFailure("HTTPS polling bağlantısı kesildi", "HttpsPollingError")
      } else if (status !in 200..299) {
        handleHttpStatusFailure("HTTPS polling isteği başarısız", status)
      } else {
        try {
          val events = JSONObject(text.orEmpty()).optJSONArray("events") ?: JSONArray()
          for (index in 0 until events.length()) processHttpEvent(events.optJSONObject(index) ?: continue)
          if (!closed.get() && httpsPollingActive && joined && generation == httpSessionGeneration) startLongPoll(generation)
        } catch (_: Exception) {
          handleHttpSessionFailure("HTTPS polling yanıtı çözümlenemedi", "InvalidRelayPoll")
        }
      }
    }
  }

  private fun processHttpEvent(event: JSONObject) {
    if (!joined) return
    val type = event.optString("type")
    val eventRoomId = if (event.has("roomId")) event.optString("roomId") else null
    if (!shouldProcessHttpsRelayEvent(type, eventRoomId, roomIdentity.roomId)) return
    when (type) {
      "peer-joined" -> {
        val peerId = event.optString("peerId")
        if (peerId.isBlank() || peerId == httpPeerId || peerId in peerIds) return
        peerIds.add(peerId)
        if (peerIds.size > MAX_REMOTE_PEERS) {
          fatal("WAN odasında izin verilenden fazla eş var", "RoomPeerLimit", errorCode = "ROOM_FULL")
          return
        }
        publishHttpPeerStatus()
      }
      "peer-left" -> {
        peerIds.remove(event.optString("peerId"))
        publishHttpPeerStatus()
      }
      "packet" -> {
        val encoded = event.optString("data")
        if (encoded.length > MAX_BASE64_PACKET_CHARS) return
        val packet = try { Base64.decode(encoded, Base64.DEFAULT) } catch (_: IllegalArgumentException) { return }
        if (packet.isNotEmpty() && packet.size <= MAX_PACKET_BYTES) onPacket(packet)
      }
    }
  }

  private fun schedulePacketFlush() {
    if (packetFlushTask != null || pendingPackets.isEmpty()) return
    packetFlushTask = executor.schedule({
      packetFlushTask = null
      flushPendingPackets()
    }, HTTP_PACKET_BATCH_WINDOW_MS, TimeUnit.MILLISECONDS)
  }

  private fun flushPendingPackets() {
    packetFlushTask?.cancel(false)
    packetFlushTask = null
    if (!httpsPollingActive || !joined || pendingPackets.isEmpty()) return
    val peerId = httpPeerId ?: return
    val packets = JSONArray()
    repeat(minOf(MAX_HTTP_BATCH_PACKETS, pendingPackets.size)) {
      packets.put(Base64.encodeToString(pendingPackets.removeFirst(), Base64.NO_WRAP))
    }
    val send = JSONObject()
      .put("type", "send")
      .put("roomId", roomIdentity.roomId)
      .put("peerId", peerId)
      .put("packets", packets)
    enqueueHttpJson(send, httpSessionToken, httpSessionGeneration) { status, _ ->
      if (status == null) handleHttpSessionFailure("HTTPS polling packet send failed", "HttpsPollingError")
      else if (status !in 200..299) handleHttpStatusFailure("HTTPS polling packet send failed", status)
      else if (pendingPackets.isNotEmpty()) flushPendingPackets()
    }
  }

  private fun enqueueHttpJson(
    payload: JSONObject,
    token: String?,
    generation: Long,
    isPoll: Boolean = false,
    onResult: (Int?, String?) -> Unit,
  ) {
    val currentClient = httpClient ?: run { onResult(null, null); return }
    val requestBuilder = Request.Builder()
      .url(relayHttpUrl())
      .header("Cache-Control", "no-store")
      .header("Pragma", "no-cache")
      .post(payload.toString().toRequestBody(JSON_MEDIA_TYPE))
    if (token != null) requestBuilder.header("Authorization", "Bearer $token")
    val call = currentClient.newCall(requestBuilder.build())
    httpCalls.add(call)
    if (isPoll) pollCall = call
    call.enqueue(object : Callback {
      override fun onFailure(call: Call, error: IOException) {
        post {
          httpCalls.remove(call)
          if (pollCall === call) pollCall = null
          if (generation == httpSessionGeneration && httpsPollingActive) onResult(null, null)
        }
      }

      override fun onResponse(call: Call, response: Response) {
        val status = response.code
        val body = try { response.body?.string().orEmpty() } catch (_: Exception) { "" }
        response.close()
        post {
          httpCalls.remove(call)
          if (pollCall === call) pollCall = null
          if (generation == httpSessionGeneration && httpsPollingActive) onResult(status, body)
        }
      }
    })
  }

  private fun handleHttpStatusFailure(detail: String, status: Int) {
    if (status in 400..499 && status != 408 && status != 429) {
      val safeDetail = when (status) {
        401, 403 -> "HTTPS polling erişimi reddedildi (HTTP $status)"
        404 -> "HTTPS polling uç noktası bulunamadı (HTTP 404)"
        else -> "HTTPS polling isteği yapılandırma yanıtı verdi (HTTP $status)"
      }
      fatal(safeDetail, "HttpsPollingHttpError", httpStatus = status, errorCode = "HTTP_$status")
    } else {
      handleHttpSessionFailure("$detail (HTTP $status)", "HttpsPollingHttpError", status)
    }
  }

  private fun handleHttpSessionFailure(detail: String, errorClass: String, status: Int? = null) {
    if (closed.get() || failed.get() || !httpsPollingActive) return
    joined = false
    ready = false
    peerIds.clear()
    pendingPackets.clear()
    packetFlushTask?.cancel(false)
    packetFlushTask = null
    httpSessionToken = null
    httpPeerId = null
    httpSessionGeneration += 1
    cancelHttpCalls()
    closeHttpClient()
    scheduleReconnect(detail, errorClass, httpStatus = status, errorCode = "HTTPS_POLLING_ACTIVE")
  }

  private fun publishHttpPeerStatus() {
    if (peerIds.isEmpty()) publishHttpStatus(WanConnectionPhase.WAITING_FOR_PEER, "HTTPS polling etkin; eş istasyonu bekleniyor")
    else publishHttpStatus(WanConnectionPhase.VERIFYING_PEER, "HTTPS polling etkin; ${peerIds.size} eş için HMAC doğrulanmış heartbeat bekleniyor")
  }

  private fun publishHttpStatus(phase: WanConnectionPhase, detail: String) {
    publishStatus(phase, detail, errorCode = "HTTPS_POLLING_ACTIVE")
  }

  private fun relayHttpUrl(): String = "${apiBase.trimEnd('/')}/api/wan-relay"

  private fun cancelHttpCalls() {
    httpCalls.toList().forEach { try { it.cancel() } catch (_: Exception) { } }
    httpCalls.clear()
    pollCall = null
  }

  private fun closeHttpClient() {
    val old = httpClient
    httpClient = null
    if (old != null) closeClient(old)
  }

  private fun abandonHttpSession(bestEffortLeave: Boolean) {
    val oldClient = httpClient
    val token = httpSessionToken
    val peerId = httpPeerId
    httpSessionGeneration += 1
    cancelHttpCalls()
    packetFlushTask?.cancel(false)
    packetFlushTask = null
    pendingPackets.clear()
    httpSessionToken = null
    httpPeerId = null
    joined = false
    ready = false
    peerIds.clear()
    httpsPollingActive = false
    httpClient = null
    if (oldClient == null) return
    if (!bestEffortLeave || token == null || peerId == null) {
      closeClient(oldClient)
      return
    }
    try {
      val leave = JSONObject().put("type", "leave").put("roomId", roomIdentity.roomId).put("peerId", peerId)
      val request = Request.Builder()
        .url(relayHttpUrl())
        .header("Cache-Control", "no-store")
        .header("Pragma", "no-cache")
        .header("Authorization", "Bearer $token")
        .post(leave.toString().toRequestBody(JSON_MEDIA_TYPE))
        .build()
      oldClient.newCall(request).enqueue(object : Callback {
        override fun onFailure(call: Call, error: IOException) { closeClient(oldClient) }
        override fun onResponse(call: Call, response: Response) {
          response.close()
          closeClient(oldClient)
        }
      })
    } catch (_: Exception) {
      closeClient(oldClient)
    }
  }

  private fun handleSignal(socket: WebSocket, text: String, connectionPeerId: String) {
    if (closed.get()) return
    try {
      val message = JSONObject(text)
      val type = message.optString("type")
      val roomId = if (message.has("roomId")) message.optString("roomId") else null
      if (!WanRelaySignalGate.shouldProcess(type, roomId, roomIdentity.roomId)) return
      when (type) {
        "joined" -> {
          if (message.optString("peerId") != connectionPeerId || joined) return
          if (message.optString("relayProtocol") != RELAY_PROTOCOL || message.optInt("maxPacketBytes", 0) < MAX_PACKET_BYTES) {
            fatal("WAN sunucusu güncel ikili röle protokolünü desteklemiyor.", "RelayProtocolMismatch", errorCode = "OLD_RELAY_PROTOCOL")
            return
          }
          val peers = readPeerIds(message.optJSONArray("peers"), connectionPeerId)
          if (peers.size > MAX_REMOTE_PEERS) {
            fatal("WAN odasında izin verilenden fazla eş var", "RoomPeerLimit", errorCode = "ROOM_FULL")
            return
          }
          joined = true
          peerIds.clear()
          peerIds.addAll(peers)
          reconnectAttempt = 0
          if (peerIds.isEmpty()) {
            publishStatus(WanConnectionPhase.WAITING_FOR_PEER, "WSS rölesine katıldı; eş istasyonu bekleniyor")
          } else {
            publishStatus(WanConnectionPhase.VERIFYING_PEER, "WSS rölesine katıldı; ${peerIds.size} eşten doğrulanmış radyo heartbeat'i bekleniyor")
          }
        }
        "peer-joined" -> {
          if (!joined) return
          val remote = message.optString("peerId")
          if (remote.isNotBlank() && remote != connectionPeerId) {
            peerIds.add(remote)
            if (peerIds.size > MAX_REMOTE_PEERS) {
              fatal("WAN odasında izin verilenden fazla eş var", "RoomPeerLimit", errorCode = "ROOM_FULL")
              return
            }
            publishStatus(WanConnectionPhase.VERIFYING_PEER, "WSS eş bulundu (${peerIds.size}); HMAC doğrulaması bekleniyor")
          }
        }
        "peer-left" -> {
          if (!joined) return
          peerIds.remove(message.optString("peerId"))
          if (peerIds.isEmpty()) publishStatus(WanConnectionPhase.WAITING_FOR_PEER, "WSS rölesine katıldı; eş istasyonu bekleniyor")
          else publishStatus(WanConnectionPhase.VERIFYING_PEER, "WSS eşleri mevcut; HMAC doğrulaması bekleniyor")
        }
        "error" -> {
          val code = safeServerErrorCode(message.optString("error", "signaling_error"))
          when (code) {
            "room_full" -> fatal("WAN kanalı dolu; başka bir kanalı deneyin", "RoomFull", errorCode = "ROOM_FULL", closeCode = 1008)
            "peer_exists" -> handleSocketFailure(socket, "Eski WAN oturumu kapanıyor; yeni peer kimliğiyle yeniden denenecek", "PeerExists", closeCode = 1008, errorCode = "PEER_EXISTS")
            "invalid_join" -> fatal("WAN oda katılımı reddedildi; iki telefondaki grup, port, kanal ve anahtar eşleşmesini kontrol edin", "InvalidJoin", errorCode = "INVALID_JOIN", closeCode = 1008)
            else -> fatal("WAN oda katılımı reddedildi ($code)", "RelayJoinRejected", errorCode = code, closeCode = 1008)
          }
        }
      }
    } catch (error: Exception) {
      fatal("WAN signaling yanıtı çözümlenemedi", classifyWanFailure(error).errorClass, errorCode = "INVALID_SIGNAL")
    }
  }

  private fun readPeerIds(array: JSONArray?, connectionPeerId: String): Set<String> {
    if (array == null) return emptySet()
    val result = linkedSetOf<String>()
    for (index in 0 until array.length()) {
      val value = array.opt(index)
      val id = when (value) {
        is String -> value
        is JSONObject -> value.optString("peerId")
        else -> ""
      }
      if (id.isNotBlank() && id != connectionPeerId) result.add(id)
    }
    return result
  }

  private fun onDefaultNetworkChanged(network: Network) {
    if (closed.get()) return
    val networkKey = network.toString()
    val restart = shouldTriggerNetworkRestart(hasObservedDefaultNetwork, defaultNetworkKey, networkKey)
    val routeChanged = clientNetworkKey != networkKey
    val hadConnection = webSocket != null || reconnectTask != null || httpsPollingActive || httpClient != null
    defaultNetworkKey = networkKey
    activeNetwork = network
    hasObservedDefaultNetwork = true
    if (routeChanged) replaceClientForNetwork(network)
    // If the initial callback arrived after a socket was created, move that socket onto the
    // reported default network even though the callback itself is initialization, not a transition.
    if (restart || (routeChanged && hadConnection)) restartForNetworkChange()
  }

  private fun onDefaultNetworkLost(network: Network) {
    if (closed.get() || defaultNetworkKey != network.toString()) return
    defaultNetworkKey = null
    activeNetwork = null
    val hasConnection = webSocket != null || reconnectTask != null || httpsPollingActive || httpClient != null
    replaceClientForNetwork(null)
    // Let the process-default client retry while Android selects a replacement default network.
    if (hasConnection) restartForNetworkChange()
  }

  private fun replaceClientForNetwork(network: Network?, bypassProxy: Boolean = false) {
    val nextKey = network?.toString()
    val nextDirectProxy = network != null && bypassProxy
    if (clientNetworkKey == nextKey && clientUsesDirectProxy == nextDirectProxy) return
    if (httpsPollingActive) abandonHttpSession(bestEffortLeave = true)
    val previous = client
    client = buildClient(network, bypassProxy = nextDirectProxy)
    clientNetworkKey = nextKey
    clientUsesDirectProxy = nextDirectProxy
    closeClient(previous)
  }

  private fun buildClient(network: Network?, bypassProxy: Boolean, readTimeoutMillis: Long = 0L): OkHttpClient {
    val builder = OkHttpClient.Builder()
      .connectTimeout(12, TimeUnit.SECONDS)
      .readTimeout(readTimeoutMillis, TimeUnit.MILLISECONDS)
      .writeTimeout(12, TimeUnit.SECONDS)
      .pingInterval(if (readTimeoutMillis == 0L) 20 else 0, TimeUnit.SECONDS)
      .followRedirects(false)
      .followSslRedirects(false)
    if (network != null) {
      builder.socketFactory(network.socketFactory)
      builder.dns(object : Dns {
        override fun lookup(hostname: String): List<java.net.InetAddress> = network.getAllByName(hostname).toList()
      })
      if (bypassProxy) builder.proxy(Proxy.NO_PROXY)
    }
    return builder.build()
  }

  private fun closeClient(target: OkHttpClient) {
    try { target.dispatcher.cancelAll() } catch (_: Exception) { }
    try { target.connectionPool.evictAll() } catch (_: Exception) { }
    try { target.dispatcher.executorService.shutdownNow() } catch (_: Exception) { }
  }

  private fun restartForNetworkChange() {
    if (closed.get() || failed.get()) return
    abandonHttpSession(bestEffortLeave = true)
    reconnectTask?.cancel(false)
    reconnectTask = null
    reconnectAttempt = 0
    val previous = webSocket
    webSocket = null
    joined = false
    peerIds.clear()
    ready = false
    publishStatus(WanConnectionPhase.RETRYING, "Varsayılan ağ değişti; WAN yeniden bağlanıyor", errorCode = "NETWORK_CHANGED")
    if (previous != null) {
      try {
        if (!previous.close(1000, "network changed")) previous.cancel()
      } catch (_: Exception) {
        try { previous.cancel() } catch (_: Exception) { }
      }
    }
    reconnectTask = executor.schedule({
      reconnectTask = null
      connect()
    }, NETWORK_CHANGE_SETTLE_MS, TimeUnit.MILLISECONDS)
  }

  private fun handleSocketFailure(
    socket: WebSocket,
    detail: String,
    errorClass: String,
    httpStatus: Int? = null,
    closeCode: Int? = null,
    errorCode: String? = null,
  ) {
    if (closed.get() || failed.get() || webSocket !== socket) return
    webSocket = null
    joined = false
    peerIds.clear()
    ready = false
    scheduleReconnect(detail, errorClass, httpStatus, closeCode, errorCode)
  }

  private fun scheduleReconnect(
    detail: String,
    errorClass: String,
    httpStatus: Int? = null,
    closeCode: Int? = null,
    errorCode: String? = null,
  ) {
    if (closed.get() || failed.get() || reconnectTask != null) return
    val exponent = reconnectAttempt.coerceAtMost(5)
    val baseDelay = minOf(MAX_RECONNECT_DELAY_MS, INITIAL_RECONNECT_DELAY_MS * (1L shl exponent))
    reconnectAttempt += 1
    val jitter = ThreadLocalRandom.current().nextLong(0, (baseDelay / 4).coerceAtLeast(1))
    val attempt = reconnectAttempt
    publishStatus(
      WanConnectionPhase.RETRYING,
      "WAN yeniden bağlanıyor · deneme #$attempt · $detail",
      retryAttempt = attempt,
      errorClass = errorClass,
      httpStatus = httpStatus,
      closeCode = closeCode,
      errorCode = errorCode,
    )
    reconnectTask = executor.schedule({
      reconnectTask = null
      connect()
    }, baseDelay + jitter, TimeUnit.MILLISECONDS)
  }

  private fun publishStatus(
    phase: WanConnectionPhase,
    detail: String,
    retryAttempt: Int = reconnectAttempt,
    errorClass: String? = null,
    httpStatus: Int? = null,
    closeCode: Int? = null,
    errorCode: String? = null,
  ) {
    ready = joined && peerIds.isNotEmpty() && phase != WanConnectionPhase.ERROR
    onReadiness(
      WanConnectionStatus(
        phase = phase,
        detail = detail.take(MAX_STATUS_DETAIL_CHARS),
        relayPeerCount = peerIds.size,
        retryAttempt = retryAttempt,
        errorClass = errorClass,
        httpStatus = httpStatus,
        closeCode = closeCode,
        errorCode = errorCode,
        networkBinding = if (activeNetwork != null && clientNetworkKey == activeNetwork?.toString()) {
          if (clientUsesDirectProxy) WanNetworkBinding.ACTIVE_NETWORK_DIRECT else WanNetworkBinding.ACTIVE_NETWORK
        } else {
          WanNetworkBinding.PROCESS_DEFAULT
        },
      ),
    )
  }

  private fun fatal(
    detail: String,
    errorClass: String,
    httpStatus: Int? = null,
    closeCode: Int? = null,
    errorCode: String? = null,
  ) {
    if (closed.get() || !failed.compareAndSet(false, true)) return
    ready = false
    publishStatus(
      WanConnectionPhase.ERROR,
      detail,
      errorClass = errorClass,
      httpStatus = httpStatus,
      closeCode = closeCode,
      errorCode = errorCode,
    )
    onFailure(detail)
    close()
  }

  private fun safeServerErrorCode(value: String): String =
    value.takeIf { it.matches(Regex("[A-Za-z0-9_-]{1,40}")) } ?: "signaling_error"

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
        packetFlushTask?.cancel(true)
        packetFlushTask = null
        abandonHttpSession(bestEffortLeave = false)
        val socket = webSocket
        webSocket = null
        joined = false
        peerIds.clear()
        try { socket?.close(1000, "session closed") } catch (_: Exception) { }
        closeClient(client)
        executor.shutdown()
      }
    } catch (_: Exception) {
      try { webSocket?.cancel() } catch (_: Exception) { }
      try { httpClient?.dispatcher?.cancelAll() } catch (_: Exception) { }
      try { httpClient?.dispatcher?.executorService?.shutdownNow() } catch (_: Exception) { }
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
    private const val MAX_STATUS_DETAIL_CHARS = 180
    private const val HTTP_READ_TIMEOUT_MS = 17_000L
    private const val HTTP_PACKET_BATCH_WINDOW_MS = 80L
    private const val MAX_HTTP_BATCH_PACKETS = 8
    private const val MAX_PENDING_HTTP_PACKETS = 32
    private const val MAX_BASE64_PACKET_CHARS = 1_600
    private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()
    private val SESSION_TOKEN_PATTERN = Regex("[0-9a-f]{64}")

    private fun websocketUrl(base: String): String {
      val uri = java.net.URI(base)
      val scheme = if (uri.scheme.equals("https", true)) "wss" else "ws"
      val authority = buildString {
        append(uri.host)
        if (uri.port >= 0) append(":${uri.port}")
      }
      return "$scheme://$authority/api/wan-signaling"
    }
  }
}
