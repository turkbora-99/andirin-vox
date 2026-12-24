package expo.modules.voxradio.network

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNotEquals
import org.junit.jupiter.api.Test

class WanRoomIdentityTest {
  @Test
  fun `derives exact lowercase HMAC room ID and room proof`() {
    val secret = "andirin-vox-test-key-is-at-least-32-bytes".toByteArray(Charsets.UTF_8)

    val identity = WanRoomIdentity.derive(secret, "239.255.42.1", 42190, 3)

    assertEquals("89b3a12c09e0c7174127a4085a6d26e0a1a6dea8e0428de097ec809bbc1de6fb", identity.roomId)
    assertEquals("d8eddb860b4f9eecc50fb0cbd6cf07de4926f8a5f794c767ea7b664732059eec", identity.roomProof)
    assertEquals(64, identity.roomId.length)
    assertEquals(64, identity.roomProof.length)
    assertNotEquals(identity.roomId, identity.roomProof)
  }
}
