package expo.modules.voxradio.network

import java.io.IOException
import java.net.ConnectException
import java.net.SocketException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.util.ArrayDeque
import java.util.IdentityHashMap
import java.util.Locale
import javax.net.ssl.SSLException
import javax.net.ssl.SSLPeerUnverifiedException

internal data class WanFailureInfo(
  val errorClass: String,
  val errorCode: String,
  val detail: String,
)

/**
 * Convert transport exceptions into fixed, non-sensitive diagnostics. Raw exception messages can
 * contain IPs, URLs, or device details and are intentionally never returned to UI or telemetry.
 */
internal fun classifyWanFailure(error: Throwable, httpStatus: Int? = null): WanFailureInfo {
  val chain = throwableChain(error)
  val errorClass = when {
    chain.any { it is UnknownHostException } -> "UnknownHostException"
    chain.any { it is SSLPeerUnverifiedException } -> "SSLPeerUnverifiedException"
    chain.any { it is SSLException } -> "SSLException"
    chain.any { it is SocketTimeoutException } -> "SocketTimeoutException"
    chain.any { it is ConnectException } -> "ConnectException"
    chain.any { it is SocketException } -> "SocketException"
    chain.any { it is IOException } -> "IOException"
    else -> (chain.firstOrNull() ?: error).javaClass.simpleName
  }.takeIf { it.matches(Regex("[A-Za-z][A-Za-z0-9_]{0,63}")) }
    ?: "NetworkError"

  if (httpStatus != null) {
    return WanFailureInfo(errorClass, "HTTP_$httpStatus", "WSS sunucusu HTTP $httpStatus yanıtı verdi")
  }

  if (chain.any { it is UnknownHostException }) {
    return WanFailureInfo("UnknownHostException", "DNS_LOOKUP_FAILED", "DNS sunucu adresini çözemedi")
  }
  if (chain.any { it is SSLPeerUnverifiedException }) {
    return WanFailureInfo("SSLPeerUnverifiedException", "TLS_CERTIFICATE_REJECTED", "TLS sunucu sertifikası doğrulanamadı")
  }
  if (chain.any { it is SSLException }) {
    return WanFailureInfo("SSLException", "TLS_HANDSHAKE_FAILED", "TLS güvenli bağlantısı kurulamadı")
  }
  if (chain.any { it is SocketTimeoutException }) {
    return WanFailureInfo("SocketTimeoutException", "SOCKET_TIMEOUT", "WSS bağlantısı zaman aşımına uğradı")
  }

  val socketFailure = chain.firstOrNull { it is SocketException || it is ConnectException }
  if (socketFailure != null) {
    val message = chain.joinToString(" ") { it.message.orEmpty() }.lowercase(Locale.ROOT)
    return when {
      "enetunreach" in message || "network is unreachable" in message ->
        WanFailureInfo(errorClass, "NETWORK_UNREACHABLE", "Android aktif ağından sunucuya rota yok")
      "ehostunreach" in message || "no route to host" in message || "host is unreachable" in message ->
        WanFailureInfo(errorClass, "HOST_UNREACHABLE", "WSS sunucusuna ağ üzerinden ulaşılamıyor")
      "econnrefused" in message || "connection refused" in message ->
        WanFailureInfo(errorClass, "CONNECTION_REFUSED", "WSS sunucusu bağlantıyı reddetti")
      "econnreset" in message || "connection reset" in message ->
        WanFailureInfo(errorClass, "CONNECTION_RESET", "WSS bağlantısı ağ veya sunucu tarafından sıfırlandı")
      "econnaborted" in message || "software caused connection abort" in message ->
        WanFailureInfo(errorClass, "CONNECTION_ABORTED", "WSS bağlantısı kurulurken ağ bağlantıyı kesti")
      "eacces" in message || "permission denied" in message ->
        WanFailureInfo(errorClass, "SOCKET_PERMISSION_DENIED", "Android veya ağ bu soket bağlantısına izin vermedi")
      "broken pipe" in message || "epipe" in message ->
        WanFailureInfo(errorClass, "SOCKET_BROKEN_PIPE", "WSS soketi bağlantı kurulurken kapandı")
      "etimedout" in message || "connection timed out" in message ->
        WanFailureInfo(errorClass, "SOCKET_TIMEOUT", "WSS bağlantısı zaman aşımına uğradı")
      socketFailure is ConnectException ->
        WanFailureInfo(errorClass, "SOCKET_CONNECT_FAILED", "WSS sunucusuna bağlantı kurulamadı")
      else -> WanFailureInfo(errorClass, "SOCKET_EXCEPTION", "WSS ağ soketi bağlantı kuramadı")
    }
  }

  return WanFailureInfo(errorClass, "WSS_CONNECTION_FAILED", "WSS güvenli bağlantısı kurulamadı")
}

private fun throwableChain(root: Throwable): List<Throwable> {
  val result = mutableListOf<Throwable>()
  val queue = ArrayDeque<Throwable>()
  val seen = IdentityHashMap<Throwable, Boolean>()
  queue.add(root)
  while (queue.isNotEmpty() && result.size < 16) {
    val current = queue.removeFirst()
    if (seen.put(current, true) != null) continue
    result.add(current)
    current.cause?.let(queue::addLast)
    current.suppressed.take(8).forEach(queue::addLast)
  }
  return result
}
