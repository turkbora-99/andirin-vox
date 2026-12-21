package expo.modules.voxradio.ptt

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class PttStateMachineTest {
  @Test
  fun `rejects self echo and expires a remote speaker lease using injected time`() {
    var now = 100L
    val machine = PttStateMachine("unit-a", leaseTimeoutMs = 1_000, clockMs = { now })

    assertFalse(machine.receivePacket("unit-a", "A"))
    assertEquals(1, machine.snapshot().rejectedSelfEchoes)
    assertTrue(machine.receiveStart("unit-b", "Ekip B"))
    assertEquals(PttPhase.RECEIVING, machine.snapshot().phase)

    now += 1_000
    assertFalse(machine.tick())
    now += 1
    assertTrue(machine.tick())
    assertEquals(PttPhase.IDLE, machine.snapshot().phase)
  }

  @Test
  fun `only one speaker transmits and a lexicographically smaller station wins a collision`() {
    var now = 500L
    val machine = PttStateMachine("unit-b", clockMs = { now })
    assertTrue(machine.beginTransmit())
    assertEquals(PttPhase.TRANSMITTING, machine.snapshot().phase)

    assertTrue(machine.receiveStart("unit-a", "Ekip A"))
    assertEquals(PttPhase.RECEIVING, machine.snapshot().phase)
    assertEquals("unit-a", machine.snapshot().speakerId)
    assertFalse(machine.beginTransmit())

    assertTrue(machine.receiveEnd("unit-a"))
    assertEquals(PttPhase.IDLE, machine.snapshot().phase)
    assertTrue(machine.beginTransmit())
    now += 3_001
    assertEquals(PttPhase.TRANSMITTING, machine.snapshot().phase) // Local transmit is not expired by the remote lease.
  }

  @Test
  fun `keeps the current local speaker when the incoming collision loses`() {
    val machine = PttStateMachine("unit-a")
    assertTrue(machine.beginTransmit())
    assertFalse(machine.receiveStart("unit-z", "Ekip Z"))
    assertEquals(PttPhase.TRANSMITTING, machine.snapshot().phase)
    assertEquals("unit-a", machine.snapshot().speakerId)
  }
}
