package expo.modules.voxradio.network

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Build
import expo.modules.voxradio.audio.WanOpusCodec
import expo.modules.voxradio.protocol.RadioProtocol
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject
import org.webrtc.DataChannel
import org.webrtc.IceCandidate
import org.webrtc.MediaStream
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpReceiver
import org.webrtc.RtpTransceiver
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import java.io.IOException
import java.net.URI
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * DataChannel transport for WAN packet bytes. Signaling, HTTPS, SDP/ICE and network callbacks run
 * on this object's private executor, never the foreground PTT/audio command executor. The send
 * bound is 256 KiB per DataChannel: a peer over that bufferedAmount is skipped for that frame.
 */
class WanWebRtcTransport(
  context: Context,
  apiBaseUrl: String,
  private val group: String,
  private val port: Int,
  private val channel: Int,
  secret: ByteArray,
  private val onPacket: (ByteArray) -> Unit,
  private val onReadiness: (ready: Boolean, peerCount: Int, detail: String) -> Unit,
  private val onFailure: (String) -> Unit,
) : RadioTransport {
  private data class Peer(
    val id: String,
    val connection: PeerConnection,
    var dataChannel: DataChannel? = null,
    var localCodecHandshake: Boolean = false,
    var remoteCodecHandshake: Boolean = false,
    var localOfferCreated: Boolean = false,
    var remoteDescriptionSet: Boolean = false,
    val pendingCandidates: MutableList<IceCandidate> = mutableListOf(),
  ) {
    val codecReady: Boolean
      get() = dataChannel?.state() == DataChannel.State.OPEN && localCodecHandshake && remoteCodecHandshake
  }

  private val appContext = context.applicationContext
  private val apiBase = validateApiBase(apiBaseUrl, appContext)
  private val signalingUrl = websocketUrl(apiBase)
  private val roomIdentity = WanRoomIdentity.derive(secret, group, port, channel)
  private val peerId = UUID.randomUUID().toString().replace("-", "").lowercase()
  private val closed = AtomicBoolean(false)
  private val failed = AtomicBoolean(false)
  private val executor: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor { task ->
    Thread(task, "andirinvox-wan-webrtc").apply { isDaemon = true }
  }
  private val peers = linkedMapOf<String, Peer>() // Accessed only on executor.
  private val readyPeers = ConcurrentHashMap<String, DataChannel>() // Non-blocking send snapshot.
  private val client = OkHttpClient.Builder()
    .connectTimeout(12, TimeUnit.SECONDS)
    .readTimeout(20, TimeUnit.SECONDS)
    .writeTimeout(12, TimeUnit.SECONDS)
    .followRedirects(false)
    .followSslRedirects(false)
    .build()
  private val connectivityManager = appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
  private val networkCallback = object : ConnectivityManager.NetworkCallback() {
    override fun onAvailable(network: Network) = post { restartIceForAllPeers() }
    override fun onLost(network: Network) = post { restartIceForAllPeers() }
    override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) = post { restartIceForAllPeers() }
  }

  @Volatile private var factory: PeerConnectionFactory? = null
  @Volatile private var webSocket: WebSocket? = null
  @Volatile private var joined = false
  @Volatile private var allPeersReady = false
  override val isReady: Boolean get() = allPeersReady && !closed.get()
  private var iceServers: List<PeerConnection.IceServer> = emptyList()
  private var turnRefresh: ScheduledFuture<*>? = null
  private var networkCallbackRegistered = false

  init {
    require(peerId.length in 1..32) { "Generated peer ID is invalid" }
    require(group.isNotBlank()) { "WAN room group is required" }
  }

  /** Starts asynchronously; HTTP/TURN and WebSocket setup cannot block PTT service work. */
  fun start() {
    if (closed.get()) throw IllegalStateException("WAN transport is closed")
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
        connectivityManager?.registerDefaultNetworkCallback(networkCallback)
        networkCallbackRegistered = connectivityManager != null
      }
    } catch (_: Exception) {
      // ICE can still operate; a later connectivity transition may require an app restart.
    }
    onReadiness(false, 0, "WAN signaling bağlantısı kuruluyor")
    post {
      try {
        factory = createFactory(appContext)
        connectWebSocket()
      } catch (error: Exception) {
        fail(error.message ?: "WebRTC başlatılamadı")
      } catch (error: LinkageError) {
        fail(error.message ?: "WebRTC native kitaplığı başlatılamadı")
      }
    }
  }

  override fun send(bytes: ByteArray) {
    if (closed.get() || !allPeersReady) return
    val targets = readyPeers.values.toList()
    targets.forEach { dataChannel ->
      try {
        if (dataChannel.state() != DataChannel.State.OPEN || dataChannel.bufferedAmount() > MAX_BUFFERED_BYTES) return@forEach
        dataChannel.send(DataChannel.Buffer(java.nio.ByteBuffer.wrap(bytes.copyOf()), true))
      } catch (_: Exception) {
        // A concurrently closing peer is excluded on the signaling executor; keep PTT non-blocking.
      }
    }
  }

  private fun connectWebSocket() {
    if (closed.get()) return
    val request = Request.Builder().url(signalingUrl).build()
    webSocket = client.newWebSocket(request, object : WebSocketListener() {
      override fun onOpen(socket: WebSocket, response: Response) {
        post {
          if (closed.get()) return@post
          // Contract requires this to be the first and exact signaling message.
          val join = JSONObject()
            .put("type", "join")
            .put("roomId", roomIdentity.roomId)
            .put("peerId", peerId)
            .put("roomProof", roomIdentity.roomProof)
          if (!socket.send(join.toString())) fail("WAN signaling join gönderilemedi")
        }
      }

      override fun onMessage(socket: WebSocket, text: String) { post { handleSignal(text) } }
      override fun onFailure(socket: WebSocket, error: Throwable, response: Response?) {
        post { fail(error.message ?: "WAN signaling bağlantısı kesildi") }
      }
      override fun onClosed(socket: WebSocket, code: Int, reason: String) {
        if (!closed.get()) post { fail("WAN signaling bağlantısı kapandı") }
      }
    })
  }

  private fun handleSignal(text: String) {
    if (closed.get()) return
    try {
      val message = JSONObject(text)
      if (message.optString("roomId") != roomIdentity.roomId) return
      when (message.optString("type")) {
        "joined" -> {
          if (message.optString("peerId") != peerId || joined) return
          val remoteIds = readPeerIds(message.optJSONArray("peers"))
          require(remoteIds.size <= MAX_REMOTE_PEERS) { "WAN room exceeds the $MAX_REMOTE_PEERS remote-peer limit" }
          joined = true
          onReadiness(false, remoteIds.size, if (remoteIds.isEmpty()) "WAN: eş istasyonu bekleniyor" else "WAN: eş istasyonları doğrulanıyor")
          // Server authorizes TURN credentials only after join has been accepted.
          fetchTurnCredentials()
          remoteIds.forEach(::peerDiscovered)
        }
        "peer-joined" -> {
          if (!joined) return
          val remote = message.optString("peerId")
          if (remote.isNotBlank() && remote != peerId) peerDiscovered(remote)
        }
        "peer-left" -> {
          val remote = message.optString("peerId")
          if (remote.isNotBlank()) removePeer(remote)
        }
        "offer", "answer", "ice" -> {
          val remote = message.optString("from")
          if (remote.isBlank() || remote == peerId) return
          require(remote in peers || peers.size < MAX_REMOTE_PEERS) { "WAN room exceeds the $MAX_REMOTE_PEERS remote-peer limit" }
          val payload = message.optJSONObject("payload") ?: return
          when (message.optString("type")) {
            "offer" -> receiveOffer(remote, payload)
            "answer" -> receiveAnswer(remote, payload)
            "ice" -> receiveIce(remote, payload)
          }
        }
      }
    } catch (error: Exception) {
      fail(error.message ?: "WAN signaling response is invalid")
    }
  }

  private fun readPeerIds(array: JSONArray?): Set<String> {
    if (array == null) return emptySet()
    val ids = linkedSetOf<String>()
    for (index in 0 until array.length()) {
      val value = array.opt(index)
      val id = when (value) {
        is String -> value
        is JSONObject -> value.optString("peerId")
        else -> ""
      }
      if (id.isNotBlank() && id != peerId) ids.add(id)
    }
    return ids
  }

  private fun fetchTurnCredentials() {
    val body = JSONObject()
      .put("roomId", roomIdentity.roomId)
      .put("roomProof", roomIdentity.roomProof)
      .put("peerId", peerId)
      .toString()
      .toRequestBody(JSON_MEDIA_TYPE)
    val request = Request.Builder()
      .url("$apiBase/api/wan/turn-credentials")
      .post(body)
      .header("Content-Type", "application/json")
      .build()
    client.newCall(request).execute().use { response ->
      if (!response.isSuccessful) throw IOException("TURN credentials request failed (HTTP ${response.code})")
      val json = JSONObject(response.body?.string() ?: throw IOException("TURN credentials response is empty"))
      val servers = json.optJSONArray("iceServers") ?: throw IOException("TURN credentials response has no iceServers")
      val parsed = ArrayList<PeerConnection.IceServer>(servers.length())
      for (index in 0 until servers.length()) {
        val item = servers.optJSONObject(index) ?: continue
        val rawUrls = item.opt("urls")
        val urls = when (rawUrls) {
          is String -> listOf(rawUrls)
          is JSONArray -> (0 until rawUrls.length()).mapNotNull { rawUrls.optString(it).takeIf(String::isNotBlank) }
          else -> emptyList()
        }
        if (urls.isEmpty()) continue
        val username = item.optString("username")
        val credential = item.optString("credential")
        parsed.add(PeerConnection.IceServer.builder(urls)
          .setUsername(username)
          .setPassword(credential)
          .createIceServer())
      }
      if (parsed.isEmpty()) throw IOException("TURN credentials response contains no usable ICE servers")
      val ttl = json.optInt("ttlSeconds", 0)
      if (ttl <= 0) throw IOException("TURN credentials TTL is invalid")
      iceServers = parsed
      scheduleTurnRefresh(ttl)
    }
  }

  private fun scheduleTurnRefresh(ttlSeconds: Int) {
    turnRefresh?.cancel(false)
    val delay = (ttlSeconds * 0.8).toLong().coerceAtLeast(1L)
    turnRefresh = executor.schedule({
      if (closed.get() || !joined) return@schedule
      try {
        fetchTurnCredentials()
        peers.values.forEach { peer ->
          val configuration = PeerConnection.RTCConfiguration(iceServers).apply {
            sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
          }
          if (!peer.connection.setConfiguration(configuration)) throw IOException("TURN ICE configuration could not be refreshed")
        }
        restartIceForAllPeers()
      } catch (error: Exception) {
        fail(error.message ?: "TURN credentials refresh failed")
      }
    }, delay, TimeUnit.SECONDS)
  }

  private fun peerDiscovered(remoteId: String) {
    if (remoteId.isBlank() || remoteId == peerId) return
    val knownPeer = peers[remoteId]
    if (knownPeer != null) {
      if (peerId < remoteId && !knownPeer.localOfferCreated) createOffer(knownPeer, iceRestart = false)
      publishReadiness("WAN: eş istasyonlarının codec onayı bekleniyor")
      return
    }
    if (peers.size >= MAX_REMOTE_PEERS) {
      fail("WAN room exceeds the $MAX_REMOTE_PEERS remote-peer limit")
      return
    }
    val peer = createPeer(remoteId) ?: return
    if (peerId < remoteId && !peer.localOfferCreated) createOffer(peer, iceRestart = false)
    publishReadiness("WAN: eş istasyonlarının codec onayı bekleniyor")
  }

  private fun createPeer(remoteId: String): Peer? {
    peers[remoteId]?.let { return it }
    val peerFactory = factory ?: throw IllegalStateException("WebRTC factory is unavailable")
    val configuration = PeerConnection.RTCConfiguration(iceServers).apply {
      sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
    }
    val connection = peerFactory.createPeerConnection(configuration, object : PeerConnection.Observer {
      override fun onSignalingChange(state: PeerConnection.SignalingState) = Unit
      override fun onIceConnectionChange(state: PeerConnection.IceConnectionState) {
        post {
          if (state == PeerConnection.IceConnectionState.FAILED || state == PeerConnection.IceConnectionState.CLOSED) {
            removePeer(remoteId)
          }
        }
      }
      override fun onStandardizedIceConnectionChange(state: PeerConnection.IceConnectionState) = Unit
      override fun onConnectionChange(state: PeerConnection.PeerConnectionState) {
        if (state == PeerConnection.PeerConnectionState.FAILED || state == PeerConnection.PeerConnectionState.CLOSED) post { removePeer(remoteId) }
      }
      override fun onIceConnectionReceivingChange(receiving: Boolean) = Unit
      override fun onIceGatheringChange(state: PeerConnection.IceGatheringState) = Unit
      override fun onIceCandidate(candidate: IceCandidate) {
        post {
          sendSignal("ice", remoteId, JSONObject()
            .put("candidate", candidate.sdp)
            .put("sdpMid", candidate.sdpMid)
            .put("sdpMLineIndex", candidate.sdpMLineIndex))
        }
      }
      override fun onIceCandidatesRemoved(candidates: Array<IceCandidate>) = Unit
      override fun onAddStream(stream: MediaStream) = Unit
      override fun onRemoveStream(stream: MediaStream) = Unit
      override fun onDataChannel(channel: DataChannel) { post { attachDataChannel(remoteId, channel) } }
      override fun onRenegotiationNeeded() = Unit
      override fun onAddTrack(receiver: RtpReceiver, streams: Array<MediaStream>) = Unit
      override fun onTrack(transceiver: RtpTransceiver) = Unit
    }) ?: throw IllegalStateException("Could not create WebRTC PeerConnection")
    val peer = Peer(remoteId, connection)
    peers[remoteId] = peer
    publishReadiness("WAN: eş istasyonlarının codec onayı bekleniyor")
    return peer
  }

  private fun createOffer(peer: Peer, iceRestart: Boolean) {
    if (peerId >= peer.id) return
    peer.localOfferCreated = true
    if (peer.dataChannel == null) {
      val dc = peer.connection.createDataChannel(DATA_CHANNEL_LABEL, DataChannel.Init().apply { ordered = true })
      attachDataChannel(peer.id, dc)
    }
    val constraints = org.webrtc.MediaConstraints().apply {
      if (iceRestart) mandatory.add(org.webrtc.MediaConstraints.KeyValuePair("IceRestart", "true"))
    }
    peer.connection.createOffer(object : SdpObserver {
      override fun onCreateSuccess(description: SessionDescription) {
        peer.connection.setLocalDescription(object : SdpObserver {
          override fun onSetSuccess() {
            post { sendSignal("offer", peer.id, sdpPayload(peer.connection.localDescription)) }
          }
          override fun onSetFailure(error: String) { post { fail("Local WebRTC offer failed: $error") } }
          override fun onCreateSuccess(description: SessionDescription) = Unit
          override fun onCreateFailure(error: String) = Unit
        }, description)
      }
      override fun onCreateFailure(error: String) { post { fail("WebRTC offer failed: $error") } }
      override fun onSetSuccess() = Unit
      override fun onSetFailure(error: String) = Unit
    }, constraints)
  }

  private fun receiveOffer(remoteId: String, payload: JSONObject) {
    val peer = createPeer(remoteId) ?: return
    val description = sessionDescription(payload, SessionDescription.Type.OFFER) ?: return
    peer.remoteDescriptionSet = false
    peer.connection.setRemoteDescription(object : SdpObserver {
      override fun onSetSuccess() {
        post {
          peer.remoteDescriptionSet = true
          flushCandidates(peer)
          peer.connection.createAnswer(object : SdpObserver {
            override fun onCreateSuccess(answer: SessionDescription) {
              peer.connection.setLocalDescription(object : SdpObserver {
                override fun onSetSuccess() { post { sendSignal("answer", remoteId, sdpPayload(peer.connection.localDescription)) } }
                override fun onSetFailure(error: String) { post { fail("Local WebRTC answer failed: $error") } }
                override fun onCreateSuccess(description: SessionDescription) = Unit
                override fun onCreateFailure(error: String) = Unit
              }, answer)
            }
            override fun onCreateFailure(error: String) { post { fail("WebRTC answer failed: $error") } }
            override fun onSetSuccess() = Unit
            override fun onSetFailure(error: String) = Unit
          }, org.webrtc.MediaConstraints())
        }
      }
      override fun onSetFailure(error: String) { post { fail("Remote WebRTC offer failed: $error") } }
      override fun onCreateSuccess(description: SessionDescription) = Unit
      override fun onCreateFailure(error: String) = Unit
    }, description)
  }

  private fun receiveAnswer(remoteId: String, payload: JSONObject) {
    val peer = peers[remoteId] ?: return
    val description = sessionDescription(payload, SessionDescription.Type.ANSWER) ?: return
    peer.remoteDescriptionSet = false
    peer.connection.setRemoteDescription(object : SdpObserver {
      override fun onSetSuccess() { post { peer.remoteDescriptionSet = true; flushCandidates(peer) } }
      override fun onSetFailure(error: String) { post { fail("Remote WebRTC answer failed: $error") } }
      override fun onCreateSuccess(description: SessionDescription) = Unit
      override fun onCreateFailure(error: String) = Unit
    }, description)
  }

  private fun receiveIce(remoteId: String, payload: JSONObject) {
    val peer = createPeer(remoteId) ?: return
    val mid = payload.optString("sdpMid").takeIf(String::isNotEmpty)
    val index = payload.optInt("sdpMLineIndex", 0)
    val sdp = payload.optString("candidate")
    if (sdp.isBlank()) return
    val candidate = IceCandidate(mid, index, sdp)
    if (peer.remoteDescriptionSet) peer.connection.addIceCandidate(candidate)
    else if (peer.pendingCandidates.size < MAX_PENDING_ICE_CANDIDATES) peer.pendingCandidates.add(candidate)
  }

  private fun flushCandidates(peer: Peer) {
    peer.pendingCandidates.forEach { peer.connection.addIceCandidate(it) }
    peer.pendingCandidates.clear()
  }

  private fun attachDataChannel(remoteId: String, dataChannel: DataChannel) {
    val peer = peers[remoteId] ?: run { dataChannel.dispose(); return }
    peer.dataChannel?.let { previous ->
      if (previous !== dataChannel) { previous.unregisterObserver(); previous.close(); previous.dispose() }
    }
    peer.dataChannel = dataChannel
    dataChannel.registerObserver(object : DataChannel.Observer {
      override fun onBufferedAmountChange(previousAmount: Long) = Unit
      override fun onStateChange() { post { onDataChannelState(peer) } }
      override fun onMessage(buffer: DataChannel.Buffer) {
        val view = buffer.data.slice()
        if (view.remaining() > MAX_INBOUND_CONTROL_BYTES) return
        val bytes = ByteArray(view.remaining())
        view.get(bytes)
        post { handleDataChannelMessage(peer, buffer.binary, bytes) }
      }
    })
    onDataChannelState(peer)
  }

  private fun onDataChannelState(peer: Peer) {
    val dc = peer.dataChannel ?: return
    if (dc.state() == DataChannel.State.OPEN && !peer.localCodecHandshake) {
      val handshake = JSONObject().put("type", "codec-handshake").put("protocol", CODEC_PROTOCOL).toString().toByteArray(Charsets.UTF_8)
      if (dc.send(DataChannel.Buffer(java.nio.ByteBuffer.wrap(handshake), false))) peer.localCodecHandshake = true
    }
    if (dc.state() == DataChannel.State.CLOSED) removePeer(peer.id)
    publishReadiness("WAN: eş istasyonlarının codec onayı bekleniyor")
  }

  private fun handleDataChannelMessage(peer: Peer, binary: Boolean, bytes: ByteArray) {
    if (!binary) {
      if (bytes.size > MAX_CODEC_HANDSHAKE_BYTES) return
      try {
        val json = JSONObject(bytes.toString(Charsets.UTF_8))
        if (json.optString("type") == "codec-handshake" && json.optString("protocol") == CODEC_PROTOCOL) {
          peer.remoteCodecHandshake = true
          publishReadiness("WAN: codec eşleşmesi doğrulanıyor")
        }
      } catch (_: Exception) {
        // Text messages are reserved for the codec handshake; malformed control text is ignored.
      }
      return
    }
    if (bytes.size in 1..RadioProtocol.MAX_PACKET_BYTES && peer.codecReady && allPeersReady) onPacket(bytes)
  }

  private fun removePeer(remoteId: String) {
    val peer = peers.remove(remoteId) ?: return
    readyPeers.remove(remoteId)
    try { peer.dataChannel?.unregisterObserver() } catch (_: Exception) { }
    try { peer.dataChannel?.close() } catch (_: Exception) { }
    try { peer.dataChannel?.dispose() } catch (_: Exception) { }
    try { peer.connection.close() } catch (_: Exception) { }
    try { peer.connection.dispose() } catch (_: Exception) { }
    publishReadiness(if (peers.isEmpty()) "WAN: eş istasyonu bekleniyor" else "WAN: codec onayı bekleniyor")
  }

  private fun publishReadiness(detail: String) {
    val ready = joined && peers.isNotEmpty() && peers.values.all(Peer::codecReady)
    allPeersReady = ready
    readyPeers.clear()
    if (ready) peers.forEach { (id, peer) -> peer.dataChannel?.let { readyPeers[id] = it } }
    val finalDetail = if (ready) "WAN hazır · Opus/16000/1/20ms" else if (peers.isEmpty()) "WAN: eş istasyonu bekleniyor" else detail
    onReadiness(ready, peers.size, finalDetail)
  }

  private fun sendSignal(type: String, to: String, payload: JSONObject) {
    val socket = webSocket ?: return
    val message = JSONObject().put("type", type).put("roomId", roomIdentity.roomId).put("to", to).put("payload", payload)
    if (!socket.send(message.toString())) fail("WAN signaling mesajı gönderilemedi")
  }

  private fun sdpPayload(description: SessionDescription?): JSONObject {
    require(description != null) { "WebRTC local description is unavailable" }
    return JSONObject().put("type", description.type.canonicalForm()).put("sdp", description.description)
  }

  private fun sessionDescription(payload: JSONObject, fallback: SessionDescription.Type): SessionDescription? {
    val sdp = payload.optString("sdp")
    if (sdp.isBlank()) return null
    val type = when (payload.optString("type")) {
      "offer" -> SessionDescription.Type.OFFER
      "answer" -> SessionDescription.Type.ANSWER
      "pranswer" -> SessionDescription.Type.PRANSWER
      "rollback" -> SessionDescription.Type.ROLLBACK
      else -> fallback
    }
    return SessionDescription(type, sdp)
  }

  private fun restartIceForAllPeers() {
    if (closed.get() || !joined || peers.isEmpty()) return
    peers.values.filter { peerId < it.id }.forEach { peer ->
      try {
        peer.connection.restartIce()
        createOffer(peer, iceRestart = true)
      } catch (error: Exception) {
        fail(error.message ?: "WebRTC ICE restart failed")
      }
    }
  }

  private fun post(action: () -> Unit) {
    if (closed.get()) return
    try { executor.execute { if (!closed.get()) action() } } catch (_: java.util.concurrent.RejectedExecutionException) { }
  }

  private fun fail(message: String) {
    if (closed.get() || !failed.compareAndSet(false, true)) return
    onReadiness(false, peers.size, "WAN bağlantısı başarısız")
    cleanupOnExecutor()
    onFailure(message)
  }

  private fun cleanupOnExecutor() {
    if (!closed.compareAndSet(false, true)) return
    turnRefresh?.cancel(true)
    turnRefresh = null
    if (networkCallbackRegistered) {
      try { connectivityManager?.unregisterNetworkCallback(networkCallback) } catch (_: Exception) { }
      networkCallbackRegistered = false
    }
    peers.keys.toList().forEach(::removePeer)
    readyPeers.clear()
    allPeersReady = false
    try { webSocket?.close(1000, "session closed") } catch (_: Exception) { }
    webSocket = null
    try { factory?.dispose() } catch (_: Exception) { }
    factory = null
    try { client.dispatcher.cancelAll() } catch (_: Exception) { }
    try { client.connectionPool.evictAll() } catch (_: Exception) { }
    try { client.dispatcher.executorService.shutdownNow() } catch (_: Exception) { }
    try { executor.shutdown() } catch (_: Exception) { }
  }

  override fun close() {
    if (closed.get()) return
    try { executor.execute { cleanupOnExecutor() } }
    catch (_: Exception) { cleanupOnExecutor() }
  }

  companion object {
    const val CODEC_PROTOCOL = "Opus/16000/1/20ms"
    // Backend permits eight total room peers, including this device.
    const val MAX_REMOTE_PEERS = 7
    const val MAX_BUFFERED_BYTES = 256L * 1024L
    private const val DATA_CHANNEL_LABEL = "andirinvox-radio-v1"
    private const val MAX_INBOUND_CONTROL_BYTES = RadioProtocol.MAX_PACKET_BYTES + 256
    private const val MAX_CODEC_HANDSHAKE_BYTES = 256
    private const val MAX_PENDING_ICE_CANDIDATES = 128
    private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()

    /** Check the packaged Java API without loading JNI; the factory starts only on explicit WAN use. */
    fun isApiPackaged(context: Context): Boolean = try {
      Class.forName("org.webrtc.PeerConnectionFactory", false, context.classLoader)
      true
    } catch (_: Throwable) {
      false
    }

    fun validateApiBaseUrl(raw: String, context: Context): String = validateApiBase(raw, context.applicationContext)

    private fun createFactory(context: Context): PeerConnectionFactory {
      synchronized(PeerConnectionFactory::class.java) {
        if (!sdkInitialized) {
          PeerConnectionFactory.initialize(
            PeerConnectionFactory.InitializationOptions.builder(context).createInitializationOptions(),
          )
          sdkInitialized = true
        }
      }
      return PeerConnectionFactory.builder().createPeerConnectionFactory()
        ?: throw IllegalStateException("WebRTC factory initialization returned null")
    }

    private fun validateApiBase(raw: String, context: Context): String {
      require(raw.isNotBlank()) { "WAN API base URL is required" }
      val value = raw.trim().trimEnd('/')
      val uri = try { URI(value) } catch (_: Exception) { throw IllegalArgumentException("WAN API base URL is invalid") }
      require(uri.host != null && uri.userInfo == null && uri.query == null && uri.fragment == null) { "WAN API base URL is invalid" }
      val host = uri.host.lowercase()
      val loopback = host == "localhost" || host.endsWith(".localhost") || host == "::1" || host.startsWith("127.")
      val debug = (context.applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0
      val devEmulatorHost = debug && host == "10.0.2.2"
      require(uri.scheme.equals("https", true) || (uri.scheme.equals("http", true) && (loopback || devEmulatorHost))) {
        "WAN API base URL must use HTTPS outside loopback/development"
      }
      require(uri.scheme.equals("http", true) || uri.scheme.equals("https", true)) { "WAN API base URL scheme must be HTTP(S)" }
      return value
    }

    private fun websocketUrl(base: String): String {
      val uri = URI(base)
      val scheme = if (uri.scheme.equals("https", true)) "wss" else "ws"
      val authority = buildString {
        append(uri.host)
        if (uri.port >= 0) append(":${uri.port}")
      }
      return "$scheme://$authority/api/wan-signaling"
    }

    @Volatile private var sdkInitialized = false
  }
}
