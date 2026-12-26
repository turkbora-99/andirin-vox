package expo.modules.voxradio.network

/** Server errors are scoped to this WebSocket and intentionally omit roomId; other signals are room-scoped. */
internal object WanRelaySignalGate {
  fun shouldProcess(type: String, messageRoomId: String?, expectedRoomId: String): Boolean =
    type == "error" || messageRoomId == expectedRoomId
}
