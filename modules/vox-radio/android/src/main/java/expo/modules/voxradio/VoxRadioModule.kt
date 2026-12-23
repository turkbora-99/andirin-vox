package expo.modules.voxradio

import android.content.Intent
import androidx.core.content.ContextCompat
import expo.modules.voxradio.ptt.PttForegroundService
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class VoxRadioModule : Module() {
  private val eventListener: (String, Map<String, Any?>) -> Unit = { name, payload -> sendEvent(name, payload) }

  override fun definition() = ModuleDefinition {
    Name("VoxRadio")
    Events("onStatus", "onMessage", "onLocation", "onAudioLevel", "onStations")

    OnCreate { RadioEventHub.add(eventListener) }
    OnDestroy { RadioEventHub.remove(eventListener) }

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
      }
      ContextCompat.startForegroundService(context, intent)
      true
    }

    Function("pressToTalk") { sendServiceAction(PttForegroundService.ACTION_PTT_DOWN) }
    Function("releaseToTalk") { sendServiceAction(PttForegroundService.ACTION_PTT_UP) }
    Function("sendText") { text: String ->
      require(text.toByteArray(Charsets.UTF_8).size in 1..512) { "Message must be 1..512 UTF-8 bytes" }
      sendServiceAction(PttForegroundService.ACTION_SEND_TEXT, mapOf(PttForegroundService.EXTRA_TEXT to text))
    }
    Function("sendLocation") { latitude: Double, longitude: Double, accuracyM: Double, altitudeM: Double ->
      sendServiceAction(PttForegroundService.ACTION_SEND_LOCATION, mapOf(
        PttForegroundService.EXTRA_LATITUDE to latitude,
        PttForegroundService.EXTRA_LONGITUDE to longitude,
        PttForegroundService.EXTRA_ACCURACY to accuracyM,
        PttForegroundService.EXTRA_ALTITUDE to altitudeM,
      ))
    }
    Function("stopSession") { sendServiceAction(PttForegroundService.ACTION_STOP) }
    Function("getStatus") { mapOf(
      "state" to RadioRuntimeState.status,
      "speakerId" to RadioRuntimeState.activeSpeakerId,
      "speakerName" to RadioRuntimeState.activeSpeakerName,
    ) }
  }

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
