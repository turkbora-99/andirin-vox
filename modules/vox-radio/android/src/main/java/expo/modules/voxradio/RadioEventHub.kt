package expo.modules.voxradio

import android.os.Handler
import android.os.Looper
import java.util.concurrent.CopyOnWriteArraySet

internal object RadioRuntimeState {
  @Volatile var status: String = "IDLE"
  @Volatile var transportReady: Boolean = false
  @Volatile var activeSpeakerId: String? = null
  @Volatile var activeSpeakerName: String? = null
}

internal object RadioEventHub {
  private val main = Handler(Looper.getMainLooper())
  private val listeners = CopyOnWriteArraySet<(String, Map<String, Any?>) -> Unit>()

  fun add(listener: (String, Map<String, Any?>) -> Unit) { listeners.add(listener) }
  fun remove(listener: (String, Map<String, Any?>) -> Unit) { listeners.remove(listener) }

  fun emit(name: String, payload: Map<String, Any?>) {
    main.post { listeners.forEach { listener -> try { listener(name, payload) } catch (_: Exception) { } } }
  }
}
