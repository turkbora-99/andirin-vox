package expo.modules.voxradio

import android.content.Context
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.Looper

/** Owns the OS reservation for the app-created local-only access point. */
object LocalHotspotController {
  data class Snapshot(val active: Boolean, val ssid: String? = null, val passphrase: String? = null) {
    fun asMap() = mapOf("active" to active, "ssid" to ssid, "passphrase" to passphrase)
  }

  private var reservation: WifiManager.LocalOnlyHotspotReservation? = null
  private var starting = false
  @Volatile private var snapshot = Snapshot(false)

  @Synchronized
  fun start(context: Context, callback: (Snapshot?, String?) -> Unit) {
    if (snapshot.active) { callback(snapshot, null); return }
    if (starting) { callback(null, "Hotspot başlatma isteği zaten sürüyor."); return }
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      callback(null, "Uygulama içi yerel hotspot için Android 8.0 veya üzeri gerekir.")
      return
    }
    val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
    if (wifi == null) { callback(null, "Bu cihazda Wi-Fi erişim noktası API'si yok."); return }
    starting = true
    try {
      wifi.startLocalOnlyHotspot(object : WifiManager.LocalOnlyHotspotCallback() {
        override fun onStarted(value: WifiManager.LocalOnlyHotspotReservation) {
          val config = try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) value.softApConfiguration else null
          } catch (_: Exception) { null }
          @Suppress("DEPRECATION")
          val legacy = if (config == null) value.wifiConfiguration else null
          val ssid = (config?.ssid ?: legacy?.SSID.orEmpty()).trim('"')
          val passphrase = config?.passphrase ?: legacy?.preSharedKey.orEmpty().trim('"')
          if (ssid.isBlank()) {
            try { value.close() } catch (_: Exception) { }
            synchronized(this@LocalHotspotController) {
              reservation = null
              starting = false
              snapshot = Snapshot(false)
            }
            val message = "Android hotspot'u ayırdı ancak SSID bilgisini vermedi; bu ağ için QR oluşturulamıyor."
            callback(null, message)
            RadioEventHub.emit("onHotspotStatus", mapOf("active" to false, "error" to message))
            return
          }
          synchronized(this@LocalHotspotController) {
            reservation = value
            starting = false
            snapshot = Snapshot(true, ssid, passphrase)
          }
          callback(snapshot, null)
          RadioEventHub.emit("onHotspotStatus", snapshot.asMap())
        }

        override fun onStopped() {
          synchronized(this@LocalHotspotController) {
            reservation = null
            starting = false
            snapshot = Snapshot(false)
          }
          RadioEventHub.emit("onHotspotStatus", snapshot.asMap())
        }

        override fun onFailed(reason: Int) {
          synchronized(this@LocalHotspotController) {
            starting = false
            reservation = null
            snapshot = Snapshot(false)
          }
          val message = when (reason) {
            ERROR_NO_CHANNEL -> "Android hotspot için uygun Wi-Fi kanalı bulamadı. Wi-Fi/tethering ayarlarını kontrol edip yeniden deneyin."
            ERROR_INCOMPATIBLE_MODE -> "Bu cihazın mevcut Wi-Fi/tethering modu yerel hotspot ile uyumsuz."
            ERROR_TETHERING_DISALLOWED -> "Android veya operatör bu cihazda hotspot başlatılmasına izin vermedi."
            else -> "Android yerel hotspot'u başlatamadı (kod $reason). Wi-Fi ve tethering ayarlarını kontrol edin."
          }
          callback(null, message)
          RadioEventHub.emit("onHotspotStatus", mapOf("active" to false, "error" to message))
        }
      }, Handler(Looper.getMainLooper()))
    } catch (error: Exception) {
      synchronized(this) { starting = false }
      val message = when (error) {
        is SecurityException -> "Android Wi-Fi iznini reddetti. Yakındaki Wi-Fi (Android 13+) veya Konum (Android 12 ve altı) iznini uygulama ayarlarından verin."
        is IllegalStateException -> error.message ?: "Android mevcut Wi-Fi modunda hotspot başlatamıyor."
        else -> error.message ?: "Android yerel hotspot isteğini reddetti (${error.javaClass.simpleName})."
      }
      callback(null, message)
      RadioEventHub.emit("onHotspotStatus", mapOf("active" to false, "error" to message))
    }
  }

  @Synchronized
  fun stop(): Snapshot {
    val held = reservation
    reservation = null
    starting = false
    snapshot = Snapshot(false)
    try { held?.close() } catch (_: Exception) { }
    RadioEventHub.emit("onHotspotStatus", snapshot.asMap())
    return snapshot
  }

  fun current(): Snapshot = snapshot
}
