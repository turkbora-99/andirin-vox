package expo.modules.voxradio.network

import java.io.IOException
import java.net.SocketException
import java.net.UnknownHostException
import javax.net.ssl.SSLHandshakeException
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Test

class WanFailureClassifierTest {
  @Test
  fun `classifies cellular route failure without exposing raw socket message`() {
    val failure = IOException(
      "connect failed to https://private-device.invalid/hidden?token=do-not-copy",
      SocketException("ENETUNREACH (Network is unreachable)"),
    )

    val result = classifyWanFailure(failure)

    assertEquals("SocketException", result.errorClass)
    assertEquals("NETWORK_UNREACHABLE", result.errorCode)
    assertEquals("Android aktif ağından sunucuya rota yok", result.detail)
    assertFalse(result.detail.contains("private-device"))
    assertFalse(result.detail.contains("token"))
  }

  @Test
  fun `classifies DNS TLS and HTTP failures with stable safe codes`() {
    assertEquals("DNS_LOOKUP_FAILED", classifyWanFailure(UnknownHostException("sensitive-host.invalid")).errorCode)
    assertEquals("TLS_HANDSHAKE_FAILED", classifyWanFailure(SSLHandshakeException("private cert detail")).errorCode)
    assertEquals("HTTP_503", classifyWanFailure(IOException("server body secret"), 503).errorCode)
  }

  @Test
  fun `classifies common socket errors independently of localized message text`() {
    assertEquals("CONNECTION_RESET", classifyWanFailure(SocketException("Connection reset by peer")).errorCode)
    assertEquals("CONNECTION_REFUSED", classifyWanFailure(SocketException("ECONNREFUSED")).errorCode)
    assertEquals("HOST_UNREACHABLE", classifyWanFailure(SocketException("No route to host")).errorCode)
  }
}
