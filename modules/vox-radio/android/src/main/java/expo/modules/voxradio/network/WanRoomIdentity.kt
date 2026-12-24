package expo.modules.voxradio.network

import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/** The channel key is used only locally to derive these capability values. */
data class WanRoomIdentity(val roomId: String, val roomProof: String) {
  companion object {
    fun derive(secret: ByteArray, group: String, port: Int, channel: Int): WanRoomIdentity {
      require(secret.size >= 32) { "Channel key must contain at least 32 UTF-8 bytes" }
      require(port in 1..65535) { "Port must be between 1 and 65535" }
      require(channel in 1..15) { "Channel must be 1..15" }
      val scope = "$group|$port|$channel"
      return WanRoomIdentity(
        hmacHex(secret, "andirinvox-room-v1|$scope"),
        hmacHex(secret, "andirinvox-room-proof-v1|$scope"),
      )
    }

    private fun hmacHex(secret: ByteArray, message: String): String {
      val mac = Mac.getInstance("HmacSHA256")
      mac.init(SecretKeySpec(secret, "HmacSHA256"))
      return mac.doFinal(message.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it.toInt() and 0xff) }
    }
  }
}
