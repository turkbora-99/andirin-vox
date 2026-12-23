import { describe, expect, it } from "vitest";
import {
  decodeLocationPayload,
  decodePacket,
  decodeTextPayload,
  encodeLocationPayload,
  encodePacket,
  encodeTextPayload,
  PacketError,
  PacketType,
} from "../src/core-protocol/codec";
import { FrameJitterBuffer } from "../src/core-protocol/jitter-buffer";
import { PacketReplayGuard, SequenceReplayWindow } from "../src/core-protocol/replay-window";
import { PttStateMachine } from "../src/ptt/state-machine";

const secret = "andirin-vox-test-key-32-byte-minimum";

function packet(overrides: Partial<Parameters<typeof encodePacket>[0]> = {}) {
  return {
    type: PacketType.TEXT,
    channel: 3,
    sequence: 42,
    sessionId: 0x12345678,
    timestampMs: 1_700_000_000_123,
    senderId: "ekip-1",
    payload: encodeTextPayload("Dağ geçidindeyim, sinyal iyi."),
    ...overrides,
  };
}

describe("authenticated LAN protocol", () => {
  it("round-trips a signed UTF-8 text frame deterministically", () => {
    const encoded = encodePacket(packet(), secret);
    const decoded = decodePacket(encoded, secret);
    expect(decoded).toMatchObject({ type: PacketType.TEXT, channel: 3, sequence: 42, sessionId: 0x12345678, timestampMs: 1_700_000_000_000, senderId: "ekip-1" });
    expect(decodeTextPayload(decoded.payload)).toBe("Dağ geçidindeyim, sinyal iyi.");
  });

  it("rejects packets truncated or with inconsistent declared lengths", () => {
    const bytes = encodePacket(packet(), secret);
    expect(() => decodePacket(bytes.subarray(0, 9), secret)).toThrowError(PacketError);
    const damaged = bytes.slice();
    damaged[19] = (damaged[19] ?? 0) + 1;
    expect(() => decodePacket(damaged, secret)).toThrowError(/uzunluk/);
  });

  it("rejects a wrong key and a corrupted signature in constant-time comparison", () => {
    const bytes = encodePacket(packet(), secret);
    expect(() => decodePacket(bytes, "another-key-which-is-at-least-32-bytes" )).toThrowError(/HMAC/);
    const corrupted = bytes.slice();
    corrupted[corrupted.length - 1] = (corrupted.at(-1) ?? 0) ^ 0x80;
    expect(() => decodePacket(corrupted, secret)).toThrowError(/HMAC/);
  });

  it("encrypts v3 payloads with AES-GCM and rejects mismatched channel modes", () => {
    const encrypted = encodePacket(packet(), secret, true);
    expect(encrypted[2]).toBe(3);
    const decoded = decodePacket(encrypted, secret, true);
    expect(decoded.encrypted).toBe(true);
    expect(decodeTextPayload(decoded.payload)).toBe("Dağ geçidindeyim, sinyal iyi.");
    expect(() => decodePacket(encrypted, secret, false)).toThrowError(/şifreleme ayarı/);
    expect(() => decodePacket(encodePacket(packet(), secret), secret, true)).toThrowError(/şifreleme ayarı/);
  });

  it("round-trips coordinates, accuracy and altitude without trusting absent values", () => {
    const encoded = encodeLocationPayload({ latitude: 37.57639, longitude: 36.35056, accuracyM: 7.5, altitudeM: 1050 });
    const decoded = decodeLocationPayload(encoded);
    expect(decoded.latitude).toBeCloseTo(37.57639, 6);
    expect(decoded.longitude).toBeCloseTo(36.35056, 6);
    expect(decoded.accuracyM).toBeCloseTo(7.5, 3);
    expect(decoded.altitudeM).toBeCloseTo(1050, 2);
    expect(decodeLocationPayload(encodeLocationPayload({ latitude: -33.9, longitude: 151.2, accuracyM: null, altitudeM: -300 })).altitudeM).toBeCloseTo(-300, 2);
    expect(decodeLocationPayload(encodeLocationPayload({ latitude: 0, longitude: 0, accuracyM: null, altitudeM: null }))).toMatchObject({ accuracyM: null, altitudeM: null });
    expect(() => encodeLocationPayload({ latitude: 91, longitude: 0, accuracyM: null, altitudeM: null })).toThrowError(/Enlem/);
  });

  it("rejects short channel secrets before signing", () => {
    expect(() => encodePacket(packet(), "short-key")).toThrowError(/32/);
  });
});

describe("reorder buffer and PTT lock", () => {
  it("reorders, drops duplicates and signals missing packets for PLC", () => {
    const buffer = new FrameJitterBuffer(4);
    expect(buffer.push({ sequence: 10, bytes: new Uint8Array([10]) })).toBe(true);
    expect(buffer.push({ sequence: 12, bytes: new Uint8Array([12]) })).toBe(true);
    expect(buffer.push({ sequence: 11, bytes: new Uint8Array([11]) })).toBe(true);
    expect(buffer.push({ sequence: 11, bytes: new Uint8Array([99]) })).toBe(false);
    expect(buffer.pull()).toMatchObject({ sequence: 10, lost: false });
    expect(buffer.pull()).toMatchObject({ sequence: 11, lost: false });
    expect(buffer.pull()).toMatchObject({ sequence: 12, lost: false });
    expect(buffer.metrics.droppedDuplicates).toBe(1);
  });

  it("marks a missing frame as PLC and expires a remote speaker lease", () => {
    let now = 100;
    const machine = new PttStateMachine("unit-a", { now: () => now, leaseTimeoutMs: 1_000 });
    expect(machine.receiveStart("unit-b", "Ekip B")).toBe(true);
    expect(machine.snapshot.state).toBe("RECEIVING");
    now += 999;
    expect(machine.tick()).toBe(false);
    now += 2;
    expect(machine.tick()).toBe(true);
    expect(machine.snapshot.state).toBe("IDLE");
    const buffer = new FrameJitterBuffer();
    buffer.push({ sequence: 2, bytes: new Uint8Array([2]) });
    expect(buffer.pull()).toMatchObject({ sequence: 2, lost: false });
    expect(buffer.pull()).toMatchObject({ sequence: 3, lost: true, bytes: null });
  });

  it("enforces single-speaker state and ignores its own multicast echo", () => {
    let now = 100;
    const machine = new PttStateMachine("unit-b", { now: () => now });
    expect(machine.receivePacket("unit-b", "Ekip B")).toBe(false);
    expect(machine.snapshot.rejectedSelfEchoes).toBe(1);
    expect(machine.beginTransmit()).toBe(true);
    expect(machine.receiveStart("unit-a", "Ekip A")).toBe(true);
    expect(machine.snapshot.state).toBe("RECEIVING");
    expect(machine.beginTransmit()).toBe(false);
    expect(machine.receiveEnd("unit-a")).toBe(true);
    expect(machine.snapshot.state).toBe("IDLE");
    now += 1;
  });
});

describe("authenticated packet replay window", () => {
  it("rejects duplicates but accepts bounded UDP reordering per session and type", () => {
    const guard = new PacketReplayGuard();
    expect(guard.accept("unit-a", 10, PacketType.AUDIO, 5)).toBe(true);
    expect(guard.accept("unit-a", 10, PacketType.AUDIO, 5)).toBe(false);
    expect(guard.accept("unit-a", 10, PacketType.AUDIO, 4)).toBe(true);
    expect(guard.accept("unit-a", 10, PacketType.AUDIO, 4)).toBe(false);
    expect(guard.accept("unit-a", 10, PacketType.TEXT, 5)).toBe(true);
    expect(guard.accept("unit-a", 11, PacketType.AUDIO, 5)).toBe(true);
  });

  it("handles unsigned sequence wrap and rejects packets outside the receive window", () => {
    const window = new SequenceReplayWindow();
    expect(window.accept(0xffff_ffff)).toBe(true);
    expect(window.accept(0)).toBe(true);
    expect(window.accept(0xffff_ffff)).toBe(false);
    expect(window.accept(40)).toBe(true);
    expect(window.accept(0)).toBe(false);
  });
});
