package expo.modules.voxradio.ptt

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.AutomaticGainControl
import android.media.audiofx.NoiseSuppressor
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import expo.modules.voxradio.R
import expo.modules.voxradio.RadioEventHub
import expo.modules.voxradio.RadioRuntimeState
import expo.modules.voxradio.audio.OpusCodec
import expo.modules.voxradio.audio.PcmFrameAccumulator
import expo.modules.voxradio.audio.PassThroughOpusCodec
import expo.modules.voxradio.audio.WanOpusCodec
import expo.modules.voxradio.network.EncodedPacketJitterBuffer
import expo.modules.voxradio.network.FrameJitterBuffer
import expo.modules.voxradio.network.HybridAudioPayload
import expo.modules.voxradio.network.RadioTransport
import expo.modules.voxradio.network.UdpRadioTransport
import expo.modules.voxradio.network.WanRelayTransport
import expo.modules.voxradio.network.WanConnectionStatus
import expo.modules.voxradio.network.isStationIdConflict
import expo.modules.voxradio.network.shouldReportStationIdConflict
import expo.modules.voxradio.protocol.FrameType
import expo.modules.voxradio.protocol.PacketReplayGuard
import expo.modules.voxradio.protocol.RadioPacket
import expo.modules.voxradio.protocol.RadioProtocol
import java.security.SecureRandom
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.log10
import kotlin.math.sqrt

class PttForegroundService : Service() {
  companion object {
    const val ACTION_START = "expo.modules.voxradio.START"
    const val ACTION_STOP = "expo.modules.voxradio.STOP"
    const val ACTION_PTT_DOWN = "expo.modules.voxradio.PTT_DOWN"
    const val ACTION_PTT_UP = "expo.modules.voxradio.PTT_UP"
    const val ACTION_SEND_TEXT = "expo.modules.voxradio.SEND_TEXT"
    const val ACTION_SEND_LOCATION = "expo.modules.voxradio.SEND_LOCATION"
    const val ACTION_LIVE_LOCATION_START = "expo.modules.voxradio.LIVE_LOCATION_START"
    const val ACTION_LIVE_LOCATION_STOP = "expo.modules.voxradio.LIVE_LOCATION_STOP"

    const val EXTRA_GROUP = "group"
    const val EXTRA_PORT = "port"
    const val EXTRA_CHANNEL = "channel"
    const val EXTRA_SECRET = "secret"
    const val EXTRA_SENDER_ID = "senderId"
    const val EXTRA_SENDER_NAME = "senderName"
    const val EXTRA_TEXT = "text"
    const val EXTRA_LATITUDE = "latitude"
    const val EXTRA_LONGITUDE = "longitude"
    const val EXTRA_ACCURACY = "accuracyM"
    const val EXTRA_ALTITUDE = "altitudeM"
    const val EXTRA_ENCRYPTION = "encryptionEnabled"
    const val EXTRA_NETWORK_MODE = "networkMode"
    const val EXTRA_API_BASE_URL = "apiBaseUrl"

    private const val NOTIFICATION_CHANNEL = "andirinvox-radio"
    private const val NOTIFICATION_ID = 42190
    private const val LEASE_TIMEOUT_MS = 3_000L
    private const val MAX_TRANSMIT_MS = 30_000L
    private const val STATION_TIMEOUT_MS = 8_000L
    private const val PLAYBACK_RETRY_DELAY_MS = 1_500L
  }

  private data class StationPresence(val lastSeenElapsedMs: Long, val lastSeenMs: Long, val rttMs: Long?)
  private enum class PacketTransport { LAN, WAN }

  private val serviceExecutor = Executors.newSingleThreadExecutor { r -> Thread(r, "andirinvox-ptt-service") }
  private val heartbeatExecutor: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "andirinvox-lease") }
  private val audioExecutor: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "andirinvox-audio-playout") }
  private val sequences = FrameType.values().associateWith { AtomicLong(0) }
  private val replayGuard = PacketReplayGuard()
  private val stations = linkedMapOf<String, StationPresence>()
  private val pendingPings = linkedMapOf<Long, Long>()
  private val secureRandom = SecureRandom()
  private val sendLock = Any()
  private val jitter = FrameJitterBuffer(8)
  private val encodedJitter = EncodedPacketJitterBuffer(8, WanOpusCodec.MAX_OPUS_PACKET_BYTES + 1)
  @Volatile private var codec: OpusCodec = PassThroughOpusCodec()
  @Volatile private var wanCodec: WanOpusCodec? = null
  private var wanCodecUnavailableReason: String? = null

  @Volatile private var transports: List<RadioTransport> = emptyList()
  @Volatile private var wanTransport: WanRelayTransport? = null
  @Volatile private var lastWanStatus: WanConnectionStatus? = null
  @Volatile private var running = false
  @Volatile private var audioRecord: AudioRecord? = null
  @Volatile private var audioTrack: AudioTrack? = null
  @Volatile private var captureThread: Thread? = null
  @Volatile private var playoutTask: ScheduledFuture<*>? = null
  @Volatile private var playbackRetryTask: ScheduledFuture<*>? = null
  @Volatile private var leaseCheckTask: ScheduledFuture<*>? = null
  @Volatile private var stationHeartbeatTask: ScheduledFuture<*>? = null
  @Volatile private var txTimeoutTask: ScheduledFuture<*>? = null
  @Volatile private var activeSpeakerId: String? = null
  @Volatile private var activeSpeakerName: String? = null
  @Volatile private var activeSpeakerSessionId: Long? = null
  @Volatile private var sessionId = 0L
  @Volatile private var transmitting = false
  @Volatile private var liveLocationListener: LocationListener? = null
  @Volatile private var liveLocationSharing = false
  @Volatile private var currentState = "IDLE"
  @Volatile private var txStartedElapsedMs = 0L
  @Volatile private var lastAudioLevelEmitMs = 0L
  private var lastStationConflictWarningElapsedMs = 0L
  private var pttStateMachine: PttStateMachine? = null

  private var groupAddress = "239.255.42.1"
  private var port = 42190
  private var channel = 1
  private var encryptionEnabled = false
  private var networkMode = "LAN"
  private var apiBaseUrl = ""
  private var secret = ByteArray(0)
  private var senderId = ""
  private var senderName = "Andırın VOX"
  private var multicastWakeLock: PowerManager.WakeLock? = null
  private var focusRequest: AudioFocusRequest? = null
  private var focusListener: AudioManager.OnAudioFocusChangeListener? = null
  private var legacyFocusListener: AudioManager.OnAudioFocusChangeListener? = null
  private var audioModeToRestore: Int? = null
  private var previousCommunicationDevice: AudioDeviceInfo? = null
  private var previousSpeakerphoneState: Boolean? = null
  private var audioRouteStateCaptured = false
  private var communicationRouteConfigured = false
  private var forceSpeakerFallback = false
  private var playbackWarningActive = false
  private var aec: AcousticEchoCanceler? = null
  private var ns: NoiseSuppressor? = null
  private var agc: AutomaticGainControl? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val command = intent ?: return START_NOT_STICKY
    if (command.action == ACTION_START) startAsForeground(command)
    serviceExecutor.execute {
      try {
        when (command.action) {
          ACTION_START -> if (!running) { readSession(command); openTransport() }
          ACTION_STOP -> stopSession()
          ACTION_PTT_DOWN -> beginTransmit()
          ACTION_PTT_UP -> endTransmit("IDLE")
          ACTION_SEND_TEXT -> sendText(command.getStringExtra(EXTRA_TEXT).orEmpty())
          ACTION_SEND_LOCATION -> sendLocation(command)
          ACTION_LIVE_LOCATION_START -> startLiveLocation()
          ACTION_LIVE_LOCATION_STOP -> stopLiveLocation()
        }
      } catch (error: Exception) {
        if (command.action == ACTION_START) failSession(error.message ?: "Telsiz oturumu başlatılamadı")
        else if (command.action == ACTION_LIVE_LOCATION_START) {
          val detail = error.message ?: "Canlı konum paylaşımı başlatılamadı"
          stopLiveLocation(detail, error = true)
          emitStatus("WARNING", detail)
        } else emitStatus("ERROR", error.message ?: "Telsiz komutu tamamlanamadı")
      }
    }
    return START_NOT_STICKY
  }

  private fun startAsForeground(intent: Intent) {
    createNotificationChannel()
    val preparation = when (intent.getStringExtra(EXTRA_NETWORK_MODE) ?: "LAN") {
      "WAN" -> "İnternet rölesine bağlanıyor"
      "HYBRID" -> "İnternet ve yerel taşıma hazırlanıyor"
      else -> "Yerel radyo hazırlanıyor"
    }
    val notification = buildNotification(preparation)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(
        NOTIFICATION_ID,
        notification,
        ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE or ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK,
      )
    } else {
      startForeground(NOTIFICATION_ID, notification)
    }
  }

  private fun promoteLocationForeground() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(
        NOTIFICATION_ID,
        buildNotification("Kanal $channel · canlı konum paylaşımı açık"),
        ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE or ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK or ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION,
      )
    } else {
      startForeground(NOTIFICATION_ID, buildNotification("Kanal $channel · canlı konum paylaşımı açık"))
    }
  }

  private fun demoteLocationForeground() {
    if (!running) return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(
        NOTIFICATION_ID,
        buildNotification("Kanal $channel · canlı konum kapalı"),
        ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE or ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK,
      )
    } else {
      updateNotification("Kanal $channel · canlı konum kapalı")
    }
  }

  private fun startLiveLocation() {
    if (!running) throw IllegalStateException("Önce radyo oturumunu açın.")
    if (transports.none { it.isReady }) throw IllegalStateException("Ağ taşıması hazır değil; canlı konum başlatılmadı.")
    if (stations.isEmpty()) throw IllegalStateException("Doğrulanmış eş istasyonu yok; canlı konum başlatılmadı.")
    if (liveLocationSharing) return
    if (checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) != android.content.pm.PackageManager.PERMISSION_GRANTED &&
      checkSelfPermission(android.Manifest.permission.ACCESS_COARSE_LOCATION) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
      throw SecurityException("Canlı konum için uygulama kullanımdayken konum izni verin.")
    }
    val manager = getSystemService(LOCATION_SERVICE) as LocationManager
    val providers = listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER).filter { provider ->
      try { manager.isProviderEnabled(provider) } catch (_: Exception) { false }
    }
    if (providers.isEmpty()) throw IllegalStateException("Konum servisi kapalı; Android Konum ayarını açın.")
    promoteLocationForeground()
    val listener = object : LocationListener {
      override fun onLocationChanged(location: Location) {
        if (!liveLocationSharing || !running) return
        val accuracy = if (location.hasAccuracy()) location.accuracy.toDouble() else null
        val altitude = if (location.hasAltitude()) location.altitude else null
        postService {
          if (!liveLocationSharing || !running) return@postService
          try {
            val payload = RadioProtocol.locationPayload(location.latitude, location.longitude, accuracy, altitude)
            sendFrame(FrameType.LIVE_LOCATION, payload)
            RadioEventHub.emit("onLocalLiveLocation", mapOf(
              "latitude" to location.latitude, "longitude" to location.longitude,
              "accuracyM" to accuracy, "altitudeM" to altitude,
              "senderId" to senderId, "timestampMs" to location.time, "channel" to channel,
            ))
          } catch (error: Exception) {
            emitStatus("WARNING", error.message ?: "Canlı konum paketi gönderilemedi")
          }
        }
      }
    }
    liveLocationListener = listener
    liveLocationSharing = true
    providers.forEach { provider -> manager.requestLocationUpdates(provider, 5_000L, 5f, listener, android.os.Looper.getMainLooper()) }
    updateNotification("Kanal $channel · canlı konum paylaşımı açık")
    RadioEventHub.emit("onLocationSharingStatus", mapOf("enabled" to true, "detail" to "Canlı konum eş istasyonlara yayınlanıyor"))
  }

  private fun stopLiveLocation(detail: String = "Canlı konum paylaşımı kapalı", error: Boolean = false) {
    val listener = liveLocationListener
    liveLocationListener = null
    liveLocationSharing = false
    try { if (listener != null) (getSystemService(LOCATION_SERVICE) as LocationManager).removeUpdates(listener) } catch (_: Exception) { }
    try { demoteLocationForeground() } catch (_: Exception) { updateNotification("Kanal $channel · canlı konum kapalı") }
    RadioEventHub.emit("onLocationSharingStatus", mapOf("enabled" to false, "detail" to detail, "error" to error))
  }

  private fun readSession(intent: Intent) {
    groupAddress = intent.getStringExtra(EXTRA_GROUP) ?: "239.255.42.1"
    port = intent.getIntExtra(EXTRA_PORT, 42190)
    channel = intent.getIntExtra(EXTRA_CHANNEL, 1)
    secret.fill(0)
    secret = (intent.getStringExtra(EXTRA_SECRET) ?: "").toByteArray(Charsets.UTF_8)
    senderId = intent.getStringExtra(EXTRA_SENDER_ID).orEmpty().trim()
    senderName = intent.getStringExtra(EXTRA_SENDER_NAME) ?: "Andırın VOX"
    encryptionEnabled = intent.getBooleanExtra(EXTRA_ENCRYPTION, false)
    networkMode = intent.getStringExtra(EXTRA_NETWORK_MODE) ?: "LAN"
    apiBaseUrl = intent.getStringExtra(EXTRA_API_BASE_URL).orEmpty()
    require(networkMode in setOf("LAN", "WAN", "HYBRID")) { "Network mode is invalid" }
    require(networkMode == "LAN" || encryptionEnabled) { "AES-GCM encryption is mandatory for WAN and HYBRID" }
    wanCodec = null
    wanCodecUnavailableReason = null
    if (networkMode != "LAN") {
      try {
        wanCodec = WanOpusCodec()
      } catch (error: Exception) {
        if (networkMode == "WAN") throw error
        wanCodecUnavailableReason = error.message ?: "WAN Opus codec başlatılamadı"
      }
    }
    codec = wanCodec ?: PassThroughOpusCodec()
    require(senderId.isNotEmpty()) { "Station ID is required" }
    lastWanStatus = null
    lastStationConflictWarningElapsedMs = 0L
    sessionId = secureRandom.nextInt().toLong() and 0xffffffffL
    sequences.values.forEach { it.set(0) }
    replayGuard.reset()
    stations.clear()
    pendingPings.clear()
    activeSpeakerSessionId = null
    pttStateMachine = PttStateMachine(senderId, LEASE_TIMEOUT_MS)
    running = true
    RadioRuntimeState.status = "CONNECTING"
    RadioRuntimeState.transportReady = false
    emitStatus("CONNECTING", if (networkMode == "LAN") "Yerel ağ açılıyor" else "İnternet rölesi açılıyor")
  }

  private fun openTransport() {
    val opened = mutableListOf<RadioTransport>()
    try {
      if (networkMode != "WAN") {
        var udp: UdpRadioTransport? = null
        val created = UdpRadioTransport(
          applicationContext,
          groupAddress,
          port,
          onDatagram = { bytes -> postService { handleDatagram(bytes, PacketTransport.LAN) } },
          onFailure = { message -> udp?.let { failed -> postService { handleTransportFailure(failed, message) } } },
        )
        udp = created
        try {
          created.start()
          opened.add(created)
        } catch (error: Exception) {
          if (networkMode == "LAN") throw error
          emitStatus("WARNING", "HYBRID: LAN multicast açılamadı; WAN deneniyor")
        }
      }
      if (networkMode != "LAN" && wanCodec != null) {
        var wan: WanRelayTransport? = null
        try {
          val created = WanRelayTransport(
            context = applicationContext,
            apiBaseUrl = apiBaseUrl,
            group = groupAddress,
            port = port,
            channel = channel,
            secret = secret.copyOf(),
            onPacket = { bytes -> postService { handleDatagram(bytes, PacketTransport.WAN) } },
            onReadiness = { status -> postService {
              if (running) updateTransportStatus(status)
            } },
            onFailure = { message -> wan?.let { failed -> postService { handleTransportFailure(failed, message) } } },
          )
          wan = created
          wanTransport = created
          opened.add(created)
        } catch (error: Exception) {
          if (networkMode == "WAN" || opened.isEmpty()) throw error
          emitStatus("WARNING", "HYBRID: WAN açılamadı; LAN devam ediyor")
        }
      }
      if (networkMode == "HYBRID" && wanCodec == null) {
        emitStatus("WARNING", "HYBRID: ${wanCodecUnavailableReason ?: "Opus hazır değil"}; LAN devam ediyor")
      }
      transports = opened.toList()
      if (transports.isEmpty()) throw IllegalStateException("Hiçbir taşıma yolu açılamadı")
      try {
        wanTransport?.start()
      } catch (error: Exception) {
        val wan = wanTransport
        if (networkMode != "HYBRID" || transports.none { it is UdpRadioTransport }) throw error
        transports = transports.filterNot { it === wan }
        wanTransport = null
        try { wan?.close() } catch (_: Exception) { }
        emitStatus("WARNING", "HYBRID: WAN başlatılamadı; LAN devam ediyor")
      }
      if (running) {
        acquireCpuWakeLock()
        updateTransportStatus()
        scheduleLeaseCheck()
        scheduleStationHeartbeat()
      }
    } catch (error: Exception) {
      transports = emptyList()
      wanTransport = null
      opened.forEach { try { it.close() } catch (_: Exception) { } }
      failSession(error.message ?: "Yerel UDP ağı açılamadı")
    }
  }

  private fun updateTransportStatus(nextWanStatus: WanConnectionStatus? = null) {
    if (!running) return
    if (nextWanStatus != null) lastWanStatus = nextWanStatus
    val wanStatus = lastWanStatus
    val udpReady = transports.any { it is UdpRadioTransport && it.isReady }
    val wanReady = transports.any { it === wanTransport } && wanTransport?.isReady == true
    val anyTransportReady = udpReady || wanReady
    val verifiedPeerReady = anyTransportReady && stations.isNotEmpty()
    val (state, detail) = when (networkMode) {
      "LAN" -> if (verifiedPeerReady) "IDLE" to "LAN hazır · ${stations.size} HMAC doğrulanmış eş" else "CONNECTING" to if (udpReady) "Multicast açık · HMAC doğrulanmış istasyon bekleniyor" else "Yerel multicast bekleniyor"
      "WAN" -> when {
        verifiedPeerReady -> "IDLE" to "WAN hazır · ${stations.size} HMAC doğrulanmış eş"
        wanReady -> "CONNECTING" to (wanStatus?.detail ?: "WSS rölesi açık · HMAC doğrulanmış istasyon bekleniyor")
        else -> "CONNECTING" to (wanStatus?.detail ?: "WAN rölesine bağlanılıyor")
      }
      else -> when {
        verifiedPeerReady && udpReady && wanReady -> "IDLE" to "HYBRID hazır · LAN + WAN · ${stations.size} HMAC doğrulanmış eş"
        verifiedPeerReady && udpReady -> "IDLE" to "HYBRID hazır · LAN · ${stations.size} HMAC doğrulanmış eş"
        verifiedPeerReady && wanReady -> "IDLE" to "HYBRID hazır · WAN · ${stations.size} HMAC doğrulanmış eş"
        anyTransportReady -> "CONNECTING" to (wanStatus?.detail ?: "Taşıma açık · HMAC doğrulanmış istasyon bekleniyor")
        else -> "CONNECTING" to (wanStatus?.detail ?: "HYBRID · kullanılabilir taşıma yolu bekleniyor")
      }
    }
    RadioRuntimeState.transportReady = PeerReadiness.isReady(anyTransportReady, stations.size)
    emitStatus(state, detail, wanStatus)
    updateNotification("Kanal $channel · $detail")
  }

  private fun handleTransportFailure(transport: RadioTransport, message: String) {
    if (!running || transports.none { it === transport }) return
    transports = transports.filterNot { it === transport }
    if (transport === wanTransport) wanTransport = null
    try { transport.close() } catch (_: Exception) { }
    if (transports.isEmpty()) {
      failSession(message)
      return
    }
    updateTransportStatus()
    val name = if (transport is UdpRadioTransport) "LAN" else "WAN"
    emitStatus("WARNING", "$name taşıması kesildi; diğer taşıma çalışmaya devam ediyor. $message")
  }

  private fun beginTransmit() {
    if (!running) {
      emitStatus("ERROR", "Önce radyo kanalına bağlanın")
      return
    }
    if (stations.isEmpty()) {
      emitStatus("WARNING", "Doğrulanmış eş istasyonu yok; PTT gönderilmedi")
      return
    }
    if (networkMode == "WAN" && wanTransport?.isReady != true) {
      emitStatus("WARNING", "WAN ses aktarımı için eş istasyonu ve codec onayı bekleniyor")
      return
    }
    if (networkMode == "HYBRID" && transports.none { it is UdpRadioTransport } && wanTransport?.isReady != true) {
      emitStatus("WARNING", "HYBRID yayın için en az bir eş taşıma hazır olmalı")
      return
    }
    expireRemoteSpeaker()
    if (transmitting) return
    val stateMachine = pttStateMachine ?: return
    if (!stateMachine.beginTransmit()) {
      val snapshot = stateMachine.snapshot()
      setState(snapshot.phase.name, snapshot.speakerId, snapshot.speakerName)
      return
    }
    try {
      if (!acquireAudioFocus()) throw IllegalStateException("Android başka bir uygulamaya ses odağı verdi; yayın başlatılamadı")
      if (!ensureCommunicationAudioRoute()) throw IllegalStateException("Android ses çıkış rotası seçilemedi; yayın başlatılamadı")
      val record = createAudioRecord()
      audioRecord = record
      record.startRecording()
      if (record.recordingState != AudioRecord.RECORDSTATE_RECORDING) {
        throw IllegalStateException("Mikrofon kayıt başlatmadı")
      }
      enableAudioEffects(record.audioSessionId)
      transmitting = true
      txStartedElapsedMs = SystemClock.elapsedRealtime()
      activeSpeakerId = senderId
      activeSpeakerName = senderName
      activeSpeakerSessionId = sessionId
      setState("TRANSMITTING", senderId, senderName)
      sendFrame(FrameType.START, ByteArray(0))
      txTimeoutTask?.cancel(false)
      txTimeoutTask = heartbeatExecutor.schedule({ postService {
        if (transmitting && SystemClock.elapsedRealtime() - txStartedElapsedMs >= MAX_TRANSMIT_MS) {
          endTransmit("IDLE")
          emitStatus("WARNING", "Maksimum 30 saniyelik yayın süresi doldu")
        }
      } }, MAX_TRANSMIT_MS, TimeUnit.MILLISECONDS)
      startCapture(record)
      updateNotification("Kanal $channel · YAYINDA")
    } catch (error: Exception) {
      transmitting = false
      releaseCapture()
      releaseAudioFocus()
      restoreAudioMode()
      stateMachine.endTransmit()
      activeSpeakerId = null
      activeSpeakerName = null
      activeSpeakerSessionId = null
      emitStatus("ERROR", error.message ?: "Ses yakalama başlatılamadı")
    }
  }

  private fun createAudioRecord(): AudioRecord {
    val sampleRate = PassThroughOpusCodec.SAMPLE_RATE
    val frameBytes = PassThroughOpusCodec.FRAME_BYTES
    val minBuffer = AudioRecord.getMinBufferSize(sampleRate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
    if (minBuffer <= 0) throw IllegalStateException("Cihaz 16 kHz mono PCM ses girişini desteklemiyor")
    return AudioRecord.Builder()
      .setAudioSource(MediaRecorder.AudioSource.VOICE_COMMUNICATION)
      .setAudioFormat(
        AudioFormat.Builder()
          .setSampleRate(sampleRate)
          .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
          .setChannelMask(AudioFormat.CHANNEL_IN_MONO)
          .build(),
      )
      .setBufferSizeInBytes(maxOf(minBuffer * 2, frameBytes * 6))
      .build()
      .also { if (it.state != AudioRecord.STATE_INITIALIZED) { it.release(); throw IllegalStateException("AudioRecord başlatılamadı") } }
  }

  private fun startCapture(record: AudioRecord) {
    val frameBytes = PassThroughOpusCodec.FRAME_BYTES
    val frameAccumulator = PcmFrameAccumulator(frameBytes)
    captureThread = Thread({
      val input = ByteArray(frameBytes)
      while (transmitting && !Thread.currentThread().isInterrupted) {
        try {
          val read = record.read(input, 0, input.size, AudioRecord.READ_BLOCKING)
          if (read > 0 && transmitting) {
            frameAccumulator.append(input, read).forEach { frame ->
              if (transmitting) {
                emitAudioLevel(frame)
                sendFrame(FrameType.AUDIO, frame)
              }
            }
          } else if (read < 0) {
            postService { if (transmitting) endTransmit("ERROR") }
            break
          }
        } catch (_: IllegalStateException) {
          break
        }
      }
    }, "andirinvox-audio-capture").apply { isDaemon = true; start() }
  }

  private fun endTransmit(nextState: String) {
    if (!transmitting) return
    transmitting = false
    txTimeoutTask?.cancel(false)
    txTimeoutTask = null
    sendFrame(FrameType.END, ByteArray(0))
    if (nextState != "RECEIVING") pttStateMachine?.endTransmit()
    releaseCapture()
    releaseAudioEffects()
    if (audioTrack == null) {
      releaseAudioFocus()
      restoreAudioMode()
    }
    if (activeSpeakerId == senderId) {
      activeSpeakerId = null
      activeSpeakerName = null
      activeSpeakerSessionId = null
    }
    if (nextState == "IDLE") setState("IDLE", null, null)
    else if (nextState == "ERROR") emitStatus("ERROR", "Ses iletimi durdu")
    val linkStatus = when {
      networkMode == "LAN" -> "yerel ağ hazır"
      networkMode == "WAN" && wanTransport?.isReady == true -> "WAN hazır"
      networkMode == "WAN" -> "WAN eş istasyonu bekleniyor"
      transports.any { it is UdpRadioTransport } && wanTransport?.isReady == true -> "HYBRID · LAN + WAN hazır"
      transports.any { it is UdpRadioTransport } -> "HYBRID · LAN hazır"
      wanTransport?.isReady == true -> "HYBRID · WAN hazır"
      else -> "HYBRID · taşıma yolu bekleniyor"
    }
    updateNotification("Kanal $channel · $linkStatus")
  }

  private fun releaseCapture() {
    val thread = captureThread
    captureThread = null
    thread?.interrupt()
    val record = audioRecord
    audioRecord = null
    try { if (record?.recordingState == AudioRecord.RECORDSTATE_RECORDING) record.stop() } catch (_: Exception) { }
    try { record?.release() } catch (_: Exception) { }
  }

  private fun startPlayback() {
    if (playoutTask != null || !running || activeSpeakerId == null) return
    if (playbackRetryTask?.isDone == false) return
    if (!acquireAudioFocus()) {
      reportPlaybackUnavailable("Android ses odağı başka bir uygulamada; radyo bağlantısı açık kalacak ve ses tekrar denenecek")
      schedulePlaybackRetry()
      return
    }
    if (!ensureCommunicationAudioRoute()) {
      releaseAudioFocus()
      restoreAudioMode()
      reportPlaybackUnavailable("Android ses çıkış rotası seçilemedi; radyo bağlantısı açık kalacak ve ses tekrar denenecek")
      schedulePlaybackRetry()
      return
    }
    var createdTrack: AudioTrack? = null
    try {
      val sampleRate = PassThroughOpusCodec.SAMPLE_RATE
      val minimum = AudioTrack.getMinBufferSize(sampleRate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT)
      if (minimum <= 0) throw IllegalStateException("Cihaz ses çalma formatını desteklemiyor")
      val track = AudioTrack.Builder()
        .setAudioAttributes(
          AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build(),
        )
        .setAudioFormat(
          AudioFormat.Builder()
            .setSampleRate(sampleRate)
            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
            .build(),
        )
        .setTransferMode(AudioTrack.MODE_STREAM)
        .setBufferSizeInBytes(maxOf(minimum * 2, PassThroughOpusCodec.FRAME_BYTES * 8))
        .build()
      createdTrack = track
      if (track.state != AudioTrack.STATE_INITIALIZED) throw IllegalStateException("AudioTrack başlatılamadı")
      audioTrack = track
      track.play()
      if (!isAudioTrackRouteConfirmed(track)) {
        if (!selectSpeakerFallback() || !isAudioTrackRouteConfirmed(track)) {
          throw IllegalStateException("Android etkin ses çıkış rotasını doğrulayamadı")
        }
      }
      playoutTask = audioExecutor.scheduleAtFixedRate({
        try {
          val (_, packet) = (if (networkMode == "LAN") jitter.poll() else encodedJitter.poll())
            ?: return@scheduleAtFixedRate
          val pcm = when {
            packet == null -> ByteArray(PassThroughOpusCodec.FRAME_BYTES)
            networkMode == "HYBRID" -> HybridAudioPayload.unpack(packet)?.let { (isOpus, payload) ->
              if (isOpus) wanCodec?.decode(payload) ?: ByteArray(PassThroughOpusCodec.FRAME_BYTES) else payload
            } ?: ByteArray(PassThroughOpusCodec.FRAME_BYTES)
            networkMode == "LAN" -> packet
            else -> codec.decode(packet)
          }
          var offset = 0
          while (offset < pcm.size) {
            val written = track.write(pcm, offset, pcm.size - offset, AudioTrack.WRITE_BLOCKING)
            if (written <= 0) throw IllegalStateException("Ses çıkışına PCM frame yazılamadı")
            offset += written
          }
        } catch (error: Exception) {
          playoutTask?.cancel(false)
          postService {
            if (audioTrack === track) {
              stopPlayback()
              reportPlaybackUnavailable("Ses çalma kesildi; radyo bağlantısı açık kalacak ve ses tekrar denenecek: ${error.message ?: "ses çıkışı hatası"}")
              schedulePlaybackRetry()
            }
          }
        }
      }, 60, PassThroughOpusCodec.FRAME_DURATION_MS.toLong(), TimeUnit.MILLISECONDS)
      playbackRetryTask?.cancel(false)
      playbackRetryTask = null
      playbackWarningActive = false
    } catch (error: Exception) {
      playoutTask?.cancel(false)
      playoutTask = null
      audioTrack = null
      try { createdTrack?.release() } catch (_: Exception) { }
      releaseAudioFocus()
      restoreAudioMode()
      reportPlaybackUnavailable("Ses çıkışı başlatılamadı; radyo bağlantısı açık kalacak ve tekrar denenecek: ${error.message ?: "bilinmeyen ses hatası"}")
      schedulePlaybackRetry()
    }
  }

  private fun reportPlaybackUnavailable(detail: String) {
    if (playbackWarningActive) return
    playbackWarningActive = true
    emitStatus("WARNING", detail)
  }

  private fun schedulePlaybackRetry() {
    if (!running || activeSpeakerId == null || playbackRetryTask?.isDone == false) return
    playbackRetryTask = try {
      heartbeatExecutor.schedule({
        playbackRetryTask = null
        postService {
          if (running && activeSpeakerId != null && audioTrack == null && !transmitting) startPlayback()
        }
      }, PLAYBACK_RETRY_DELAY_MS, TimeUnit.MILLISECONDS)
    } catch (_: RejectedExecutionException) {
      null
    }
  }

  private fun stopPlayback() {
    playbackRetryTask?.cancel(false)
    playbackRetryTask = null
    playoutTask?.cancel(true)
    playoutTask = null
    jitter.reset()
    encodedJitter.reset()
    val track = audioTrack
    audioTrack = null
    try { if (track?.playState == AudioTrack.PLAYSTATE_PLAYING) track.stop() } catch (_: Exception) { }
    try { track?.release() } catch (_: Exception) { }
    playbackWarningActive = false
    forceSpeakerFallback = false
    if (!transmitting) {
      releaseAudioFocus()
      restoreAudioMode()
    }
  }

  private fun handleDatagram(bytes: ByteArray, source: PacketTransport) {
    if (!running) return
    val packet = RadioProtocol.decode(bytes, secret, encryptionEnabled) ?: return
    if (packet.channel != channel) return
    if (isStationIdConflict(senderId, sessionId, packet.senderId, packet.sessionId)) {
      val now = SystemClock.elapsedRealtime()
      if (shouldReportStationIdConflict(now, lastStationConflictWarningElapsedMs)) {
        lastStationConflictWarningElapsedMs = now
        emitStatus("WARNING", "İstasyon kimliği çakıştı; diğer cihazda farklı çağrı kodu kullanın", lastWanStatus, "STATION_ID_CONFLICT")
      }
      return
    }
    if (packet.senderId == senderId) return
    if (!replayGuard.accept(packet.senderId, packet.sessionId, packet.type, packet.sequence)) return
    markStationSeen(packet.senderId)
    val stateMachine = pttStateMachine ?: return
    when (packet.type) {
      FrameType.START -> {
        expireRemoteSpeaker()
        val wasTransmitting = transmitting
        if (!stateMachine.receiveStart(packet.senderId, packet.senderId)) {
          val snapshot = stateMachine.snapshot()
          if (!wasTransmitting && snapshot.phase == PttPhase.CHANNEL_BUSY) setState(snapshot.phase.name, snapshot.speakerId, snapshot.speakerName)
          return
        }
        if (wasTransmitting) endTransmit("RECEIVING")
        activeSpeakerId = packet.senderId
        activeSpeakerName = packet.senderId
        activeSpeakerSessionId = packet.sessionId
        setState("RECEIVING", packet.senderId, packet.senderId)
        startPlayback()
      }
      FrameType.AUDIO -> {
        expireRemoteSpeaker()
        if (activeSpeakerId == packet.senderId && activeSpeakerSessionId != packet.sessionId) return
        val wasTransmitting = transmitting
        if (!stateMachine.receivePacket(packet.senderId, packet.senderId)) {
          val snapshot = stateMachine.snapshot()
          if (!wasTransmitting && snapshot.phase == PttPhase.CHANNEL_BUSY) setState(snapshot.phase.name, snapshot.speakerId, snapshot.speakerName)
          return
        }
        if (wasTransmitting) endTransmit("RECEIVING")
        activeSpeakerSessionId = packet.sessionId
        if (activeSpeakerId != packet.senderId) {
          activeSpeakerId = packet.senderId
          activeSpeakerName = packet.senderId
          setState("RECEIVING", packet.senderId, packet.senderId)
          startPlayback()
          if (!running) return
        }
        if (audioTrack == null) startPlayback()
        when (networkMode) {
          "LAN" -> jitter.offer(packet.sequence, packet.payload)
          "WAN" -> encodedJitter.offer(packet.sequence, packet.payload)
          else -> {
            val taggedPayload: ByteArray? = HybridAudioPayload.pack(source == PacketTransport.WAN, packet.payload)
            if (taggedPayload != null) encodedJitter.offer(packet.sequence, taggedPayload)
          }
        }
      }
      FrameType.END -> {
        if (activeSpeakerId == packet.senderId && activeSpeakerSessionId == packet.sessionId && stateMachine.receiveEnd(packet.senderId)) {
          stopPlayback()
          activeSpeakerId = null
          activeSpeakerName = null
          activeSpeakerSessionId = null
          setState("IDLE", null, null)
        }
      }
      FrameType.HEARTBEAT -> {
        if (activeSpeakerId == packet.senderId && activeSpeakerSessionId == packet.sessionId) stateMachine.receivePacket(packet.senderId, packet.senderId)
        handleStationHeartbeat(packet)
      }
      FrameType.TEXT -> {
        val text = RadioProtocol.decodeUtf8(packet.payload)?.trim()
        if (!text.isNullOrEmpty() && packet.payload.size <= 512) {
          RadioEventHub.emit("onMessage", mapOf(
            "senderId" to packet.senderId,
            "text" to text,
            "timestampMs" to packet.timestampMs,
            "channel" to packet.channel,
          ))
        }
      }
      FrameType.LOCATION -> {
        val location = RadioProtocol.parseLocation(packet.payload) ?: return
        RadioEventHub.emit("onLocation", location + mapOf(
          "senderId" to packet.senderId,
          "timestampMs" to packet.timestampMs,
          "channel" to packet.channel,
        ))
      }
      FrameType.LIVE_LOCATION -> {
        val location = RadioProtocol.parseLocation(packet.payload) ?: return
        RadioEventHub.emit("onLiveLocation", location + mapOf(
          "senderId" to packet.senderId,
          "timestampMs" to packet.timestampMs,
          "channel" to packet.channel,
        ))
      }
    }
  }

  private fun sendText(text: String) {
    val bytes = text.trim().toByteArray(Charsets.UTF_8)
    if (!running || bytes.isEmpty() || bytes.size > 512) {
      emitStatus("ERROR", "Mesaj gönderilemedi: bağlantı veya mesaj boyutunu kontrol edin")
      return
    }
    if (transports.none { it.isReady }) {
      emitStatus("WARNING", "Ağ taşıması hazır değil; mesaj gönderilmedi")
      return
    }
    if (stations.isEmpty()) {
      emitStatus("WARNING", "Doğrulanmış eş istasyonu yok; mesaj gönderilmedi")
      return
    }
    sendFrame(FrameType.TEXT, bytes)
  }

  private fun sendLocation(intent: Intent) {
    if (!running) return
    if (transports.none { it.isReady }) {
      emitStatus("WARNING", "Ağ taşıması hazır değil; konum gönderilmedi")
      return
    }
    if (stations.isEmpty()) {
      emitStatus("WARNING", "Doğrulanmış eş istasyonu yok; konum gönderilmedi")
      return
    }
    try {
      val latitude = intent.getDoubleExtra(EXTRA_LATITUDE, Double.NaN)
      val longitude = intent.getDoubleExtra(EXTRA_LONGITUDE, Double.NaN)
      val accuracy = intent.getDoubleExtra(EXTRA_ACCURACY, -1.0).takeIf { it.isFinite() && it >= 0 }
      val altitude = intent.getDoubleExtra(EXTRA_ALTITUDE, Double.NaN).takeIf { it.isFinite() }
      sendFrame(FrameType.LOCATION, RadioProtocol.locationPayload(latitude, longitude, accuracy, altitude))
    } catch (error: Exception) {
      emitStatus("ERROR", error.message ?: "Koordinat paketi geçersiz")
    }
  }

  private fun sendFrame(type: FrameType, payload: ByteArray) {
    try {
      synchronized(sendLock) {
        if (type == FrameType.AUDIO && !transmitting) return
        val targets = transports.filter { it.isReady }
        if (targets.isEmpty()) return
        val sequence = sequences.getValue(type).getAndUpdate { (it + 1) and 0xffffffffL }
        val timestamp = System.currentTimeMillis()
        targets.forEach { target ->
          try {
            val transportPayload = if (type == FrameType.AUDIO) when {
              networkMode == "LAN" -> payload
              networkMode == "WAN" -> codec.encode(payload)
              target is UdpRadioTransport -> payload
              else -> codec.encode(payload)
            } else payload
            val packet = RadioPacket(type, channel, sequence, timestamp, senderId, transportPayload, sessionId)
            target.send(RadioProtocol.encode(packet, secret, encryptionEnabled))
          } catch (error: Exception) {
            val detail = error.message ?: "Radio packet could not be sent"
            postService { if (running) handleTransportFailure(target, detail) }
          }
        }
      }
    } catch (error: Exception) {
      val detail = error.message ?: "Radio packet could not be sent"
      postService { if (running) failSession(detail) }
    }
  }

  private fun scheduleLeaseCheck() {
    leaseCheckTask?.cancel(false)
    leaseCheckTask = heartbeatExecutor.scheduleAtFixedRate({
      if (!running) return@scheduleAtFixedRate
      postService { expireRemoteSpeaker() }
    }, 500, 500, TimeUnit.MILLISECONDS)
  }

  private fun scheduleStationHeartbeat() {
    stationHeartbeatTask?.cancel(false)
    stationHeartbeatTask = heartbeatExecutor.scheduleAtFixedRate({
      postService { if (running) sendHeartbeatProbe() }
    }, 500, 2_000, TimeUnit.MILLISECONDS)
  }

  private fun sendHeartbeatProbe() {
    val nonce = secureRandom.nextLong()
    val now = SystemClock.elapsedRealtime()
    pendingPings[nonce] = now
    pendingPings.entries.removeIf { now - it.value > 10_000L }
    while (pendingPings.size > 64) pendingPings.remove(pendingPings.keys.first())
    sendFrame(FrameType.HEARTBEAT, ByteBuffer.allocate(9).order(ByteOrder.BIG_ENDIAN).put(0).putLong(nonce).array())
    publishStations()
  }

  private fun handleStationHeartbeat(packet: RadioPacket) {
    val payload = packet.payload
    if (payload.size < 9) return
    val data = ByteBuffer.wrap(payload).order(ByteOrder.BIG_ENDIAN)
    val kind = data.get().toInt() and 0xff
    val nonce = data.long
    if (kind == 0 && payload.size == 9) {
      val target = senderId.toByteArray(Charsets.UTF_8)
      val reply = ByteBuffer.allocate(10 + target.size).order(ByteOrder.BIG_ENDIAN)
        .put(1).putLong(nonce).put(target.size.toByte()).put(target).array()
      sendFrame(FrameType.HEARTBEAT, reply)
    } else if (kind == 1 && payload.size >= 10) {
      val targetSize = data.get().toInt() and 0xff
      if (targetSize !in 1..32 || payload.size != 10 + targetSize) return
      val targetBytes = ByteArray(targetSize)
      data.get(targetBytes)
      val target = RadioProtocol.decodeUtf8(targetBytes) ?: return
      if (target != senderId) return
      val sentAt = pendingPings.remove(nonce) ?: return
      val elapsed = SystemClock.elapsedRealtime()
      stations[packet.senderId] = StationPresence(elapsed, System.currentTimeMillis(), elapsed - sentAt)
      publishStations()
    }
  }

  private fun markStationSeen(id: String) {
    if (id == senderId) return
    val previous = stations[id]
    stations[id] = StationPresence(SystemClock.elapsedRealtime(), System.currentTimeMillis(), previous?.rttMs)
    publishStations()
  }

  private fun publishStations() {
    val previousVerifiedPeerCount = stations.size
    val now = SystemClock.elapsedRealtime()
    stations.entries.removeIf { now - it.value.lastSeenElapsedMs > STATION_TIMEOUT_MS }
    RadioRuntimeState.transportReady = PeerReadiness.isReady(transports.any { it.isReady }, stations.size)
    RadioEventHub.emit("onStations", mapOf("stations" to stations.map { (id, presence) -> mapOf(
      "senderId" to id, "lastSeenMs" to presence.lastSeenMs, "rttMs" to presence.rttMs,
    ) }))
    if (previousVerifiedPeerCount != stations.size) updateTransportStatus()
  }

  private fun emitAudioLevel(frame: ByteArray) {
    val now = SystemClock.elapsedRealtime()
    if (now - lastAudioLevelEmitMs < 100L) return
    lastAudioLevelEmitMs = now
    var sum = 0.0
    var samples = 0
    var index = 0
    while (index + 1 < frame.size) {
      val sample = (((frame[index + 1].toInt() shl 8) or (frame[index].toInt() and 0xff)).toShort()).toInt()
      sum += sample.toDouble() * sample.toDouble()
      samples++
      index += 2
    }
    val rms = if (samples == 0) 0.0 else sqrt(sum / samples) / 32768.0
    val dbfs = 20.0 * log10(rms.coerceAtLeast(0.000001))
    RadioEventHub.emit("onAudioLevel", mapOf(
      "dbfs" to dbfs, "aec" to (aec?.enabled == true), "ns" to (ns?.enabled == true),
      "agc" to (agc?.enabled == true), "codec" to when (networkMode) { "LAN" -> "PCM16"; "WAN" -> "Opus"; else -> if (wanCodec == null) "PCM16" else "PCM16/Opus" },
      "bitrateKbps" to if (networkMode == "LAN" || (networkMode == "HYBRID" && wanCodec == null)) 256 else WanOpusCodec.BITRATE_BPS / 1_000,
    ))
  }

  private fun expireRemoteSpeaker() {
    if (pttStateMachine?.tick() == true) {
      stopPlayback()
      activeSpeakerId = null
      activeSpeakerName = null
      activeSpeakerSessionId = null
      setState("IDLE", null, null)
    }
  }

  private fun acquireAudioFocus(): Boolean {
    if (focusRequest != null || legacyFocusListener != null) return true
    return try {
      val manager = getSystemService(AUDIO_SERVICE) as AudioManager
      val listener = AudioManager.OnAudioFocusChangeListener { change ->
        if (change <= AudioManager.AUDIOFOCUS_LOSS) postService {
          if (transmitting) endTransmit("IDLE") else if (audioTrack != null) stopPlayback()
        }
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE)
          .setAudioAttributes(
            AudioAttributes.Builder()
              .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
              .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
              .build(),
          )
          .setOnAudioFocusChangeListener(listener)
          .setWillPauseWhenDucked(true)
          .build()
        if (manager.requestAudioFocus(request) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) return false
        focusRequest = request
      } else {
        if (manager.requestAudioFocus(listener, AudioManager.STREAM_VOICE_CALL, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) return false
        legacyFocusListener = listener
      }
      focusListener = listener
      true
    } catch (_: Exception) {
      false
    }
  }

  private fun releaseAudioFocus() {
    val manager = getSystemService(AUDIO_SERVICE) as AudioManager
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) focusRequest?.let { manager.abandonAudioFocusRequest(it) }
      else legacyFocusListener?.let { manager.abandonAudioFocus(it) }
    } catch (_: Exception) { }
    focusRequest = null
    focusListener = null
    legacyFocusListener = null
  }

  private fun restoreAudioMode() {
    if (transmitting || audioTrack != null) return
    if (!audioRouteStateCaptured && audioModeToRestore == null) return
    val manager = getSystemService(AUDIO_SERVICE) as AudioManager
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        val previous = previousCommunicationDevice
        if (previous != null && manager.availableCommunicationDevices.any { it.id == previous.id }) {
          manager.setCommunicationDevice(previous)
        }
        else manager.clearCommunicationDevice()
      } else {
        previousSpeakerphoneState?.let { manager.isSpeakerphoneOn = it }
      }
    } catch (_: Exception) { }
    previousCommunicationDevice = null
    previousSpeakerphoneState = null
    audioRouteStateCaptured = false
    communicationRouteConfigured = false
    val previousMode = audioModeToRestore
    audioModeToRestore = null
    if (previousMode != null) try { manager.mode = previousMode } catch (_: Exception) { }
  }

  private fun ensureCommunicationAudioRoute(): Boolean {
    if (communicationRouteConfigured) return true
    try {
      val manager = getSystemService(AUDIO_SERVICE) as AudioManager
      if (!audioRouteStateCaptured) {
        audioModeToRestore = manager.mode
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) previousCommunicationDevice = manager.communicationDevice
        else previousSpeakerphoneState = manager.isSpeakerphoneOn
        audioRouteStateCaptured = true
      }
      manager.mode = AudioManager.MODE_IN_COMMUNICATION
      if (manager.mode != AudioManager.MODE_IN_COMMUNICATION) return false

      val configured = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        val outputs = manager.availableCommunicationDevices
        val headsetTypes = setOf(
          AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
          AudioDeviceInfo.TYPE_BLE_HEADSET,
          AudioDeviceInfo.TYPE_WIRED_HEADSET,
          AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
          AudioDeviceInfo.TYPE_USB_HEADSET,
        )
        val speaker = outputs.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
        val selected = if (forceSpeakerFallback) speaker else {
          outputs.firstOrNull { it.type in headsetTypes }
            ?: speaker
            ?: outputs.firstOrNull()
        }
        val selectedDeviceSet = selected != null && manager.setCommunicationDevice(selected)
        if (selectedDeviceSet) true else {
          speaker != null && speaker.id != selected?.id && manager.setCommunicationDevice(speaker)
        }
      } else {
        val outputs = manager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
        val wiredRoutePresent = outputs.any {
          it.type == AudioDeviceInfo.TYPE_WIRED_HEADSET ||
            it.type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES ||
            it.type == AudioDeviceInfo.TYPE_USB_HEADSET
        }
        val activeBluetoothSco = outputs.any { it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO } && manager.isBluetoothScoOn
        if (wiredRoutePresent || activeBluetoothSco) {
          if (manager.isSpeakerphoneOn) manager.isSpeakerphoneOn = false
          !manager.isSpeakerphoneOn && (!activeBluetoothSco || manager.isBluetoothScoOn)
        } else {
          // Legacy Android cannot select/confirm a new Bluetooth communication device here;
          // use the verifiable built-in speaker instead of claiming a non-active SCO route.
          if (!manager.isSpeakerphoneOn) manager.isSpeakerphoneOn = true
          manager.isSpeakerphoneOn
        }
      }
      communicationRouteConfigured = configured
      return configured
    } catch (_: Exception) {
      communicationRouteConfigured = false
      return false
    }
  }

  private fun isAudioTrackRouteConfirmed(track: AudioTrack): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return communicationRouteConfigured
    return try {
      val routed = track.routedDevice ?: return false
      val manager = getSystemService(AUDIO_SERVICE) as AudioManager
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        manager.communicationDevice?.id == routed.id
      } else if (manager.isSpeakerphoneOn) {
        routed.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
      } else {
        routed.type in setOf(
          AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
          AudioDeviceInfo.TYPE_WIRED_HEADSET,
          AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
          AudioDeviceInfo.TYPE_USB_HEADSET,
        )
      }
    } catch (_: Exception) {
      false
    }
  }

  private fun selectSpeakerFallback(): Boolean {
    return try {
      val manager = getSystemService(AUDIO_SERVICE) as AudioManager
      val selected = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        val speaker = manager.availableCommunicationDevices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
          ?: return false
        manager.setCommunicationDevice(speaker)
      } else {
        if (!manager.isSpeakerphoneOn) manager.isSpeakerphoneOn = true
        manager.isSpeakerphoneOn
      }
      if (selected) {
        communicationRouteConfigured = true
        forceSpeakerFallback = true
      }
      selected
    } catch (_: Exception) {
      false
    }
  }

  private fun postService(action: () -> Unit) {
    try { serviceExecutor.execute(action) } catch (_: RejectedExecutionException) { }
  }

  private fun enableAudioEffects(sessionId: Int) {
    try { if (AcousticEchoCanceler.isAvailable()) aec = AcousticEchoCanceler.create(sessionId)?.apply { enabled = true } } catch (_: Exception) { }
    try { if (NoiseSuppressor.isAvailable()) ns = NoiseSuppressor.create(sessionId)?.apply { enabled = true } } catch (_: Exception) { }
    try { if (AutomaticGainControl.isAvailable()) agc = AutomaticGainControl.create(sessionId)?.apply { enabled = true } } catch (_: Exception) { }
  }

  private fun releaseAudioEffects() {
    try { aec?.release() } catch (_: Exception) { }
    try { ns?.release() } catch (_: Exception) { }
    try { agc?.release() } catch (_: Exception) { }
    aec = null; ns = null; agc = null
  }

  private fun acquireCpuWakeLock() {
    try {
      val power = getSystemService(POWER_SERVICE) as PowerManager
      if (multicastWakeLock == null) multicastWakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "AndirinVOX:radio").apply { setReferenceCounted(false) }
      multicastWakeLock?.takeIf { !it.isHeld }?.acquire()
    } catch (_: Exception) {
      emitStatus("WARNING", "CPU kilidi alınamadı; ekran kapalı ağ sürekliliği cihaz ayarına bağlı")
    }
  }

  private fun releaseResources() {
    stopLiveLocation()
    transmitting = false
    releaseCapture()
    releaseAudioEffects()
    stopPlayback()
    releaseAudioFocus()
    restoreAudioMode()
    leaseCheckTask?.cancel(false)
    leaseCheckTask = null
    stationHeartbeatTask?.cancel(false)
    stationHeartbeatTask = null
    txTimeoutTask?.cancel(false)
    txTimeoutTask = null
    val activeTransports = transports
    transports = emptyList()
    wanTransport = null
    wanCodec = null
    activeTransports.forEach { try { it.close() } catch (_: Exception) { } }
    try { multicastWakeLock?.takeIf { it.isHeld }?.release() } catch (_: Exception) { }
    multicastWakeLock = null
    synchronized(sendLock) {
      secret.fill(0)
      secret = ByteArray(0)
    }
    pttStateMachine?.reset()
    pttStateMachine = null
    stations.clear()
    pendingPings.clear()
    activeSpeakerId = null
    activeSpeakerName = null
    activeSpeakerSessionId = null
    RadioRuntimeState.status = "IDLE"
    RadioRuntimeState.transportReady = false
    RadioRuntimeState.activeSpeakerId = null
    RadioRuntimeState.activeSpeakerName = null
  }

  private fun stopSession() {
    if (transmitting) endTransmit("IDLE")
    running = false
    releaseResources()
    emitStatus("IDLE", "Oturum kapandı")
    stopForegroundCompat()
    stopSelf()
  }

  private fun failSession(message: String) {
    if (transmitting) {
      try { endTransmit("ERROR") } catch (_: Exception) { releaseCapture() }
    }
    running = false
    releaseResources()
    emitStatus("ERROR", message)
    stopForegroundCompat()
    stopSelf()
  }

  private fun setState(state: String, speakerId: String?, speakerName: String?) {
    currentState = state
    activeSpeakerId = speakerId
    activeSpeakerName = speakerName
    RadioRuntimeState.status = state
    RadioRuntimeState.activeSpeakerId = speakerId
    RadioRuntimeState.activeSpeakerName = speakerName
    emitStatus(state, if (speakerName.isNullOrBlank()) "Kanal $channel" else speakerName)
  }

  private fun emitStatus(state: String, detail: String, wanStatus: WanConnectionStatus? = lastWanStatus, errorCode: String? = null) {
    if (state != "WARNING") {
      currentState = state
      RadioRuntimeState.status = state
    }
    RadioEventHub.emit("onStatus", mapOf(
      "state" to state,
      "detail" to detail,
      "speakerId" to activeSpeakerId,
      "speakerName" to activeSpeakerName,
      "channel" to channel,
      "connected" to running,
      "phase" to wanStatus?.phase?.name,
      "networkDetail" to wanStatus?.detail,
      "relayPeerCount" to wanStatus?.relayPeerCount,
      "verifiedPeerCount" to stations.size,
      "retryAttempt" to wanStatus?.retryAttempt,
      "errorClass" to wanStatus?.errorClass,
      "networkBinding" to wanStatus?.networkBinding?.name,
      "httpStatus" to wanStatus?.httpStatus,
      "closeCode" to wanStatus?.closeCode,
      "errorCode" to (errorCode ?: wanStatus?.errorCode),
    ))
  }

  private fun createNotificationChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
    if (manager.getNotificationChannel(NOTIFICATION_CHANNEL) == null) {
      manager.createNotificationChannel(
        NotificationChannel(NOTIFICATION_CHANNEL, "Andırın VOX telsiz", NotificationManager.IMPORTANCE_LOW).apply {
          description = "Yerel ses kanalının ve mikrofon kullanımının durumu"
          setShowBadge(false)
        },
      )
    }
  }

  private fun buildNotification(status: String): Notification {
    val launch = packageManager.getLaunchIntentForPackage(packageName)
    val pending = launch?.let {
      PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }
    return NotificationCompat.Builder(this, NOTIFICATION_CHANNEL)
      .setSmallIcon(R.drawable.ic_stat_andirinvox_radio)
      .setContentTitle("Andırın VOX")
      .setContentText(status)
      .setContentIntent(pending)
      .setCategory(NotificationCompat.CATEGORY_SERVICE)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .build()
  }

  private fun updateNotification(status: String) {
    try { (getSystemService(NOTIFICATION_SERVICE) as NotificationManager).notify(NOTIFICATION_ID, buildNotification(status)) } catch (_: Exception) { }
  }

  @Suppress("DEPRECATION")
  private fun stopForegroundCompat() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) stopForeground(STOP_FOREGROUND_REMOVE) else stopForeground(true)
  }

  override fun onDestroy() {
    running = false
    releaseResources()
    try { heartbeatExecutor.shutdownNow() } catch (_: Exception) { }
    try { audioExecutor.shutdownNow() } catch (_: Exception) { }
    try { serviceExecutor.shutdownNow() } catch (_: Exception) { }
    super.onDestroy()
  }
}
