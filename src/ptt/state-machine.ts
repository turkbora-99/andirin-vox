export type PttState = "IDLE" | "TRANSMITTING" | "RECEIVING" | "CHANNEL_BUSY";

export type PttSnapshot = {
  state: PttState;
  speakerId: string | null;
  speakerName: string | null;
  lastPacketTimeMs: number | null;
  rejectedSelfEchoes: number;
  rejectedStarts: number;
};

export type PttEvent = "state" | "self-echo" | "lease-expired" | "collision-yield";
export type PttListener = (snapshot: PttSnapshot, event: PttEvent) => void;

/** Deterministic LAN PTT model. Clock is injected so lease behavior is unit-testable. */
export class PttStateMachine {
  private snapshotValue: PttSnapshot = {
    state: "IDLE",
    speakerId: null,
    speakerName: null,
    lastPacketTimeMs: null,
    rejectedSelfEchoes: 0,
    rejectedStarts: 0,
  };
  private readonly listeners = new Set<PttListener>();
  private readonly selfId: string;
  private readonly leaseTimeoutMs: number;
  private readonly now: () => number;

  constructor(selfId: string, options: { leaseTimeoutMs?: number; now?: () => number } = {}) {
    if (!selfId.trim()) throw new Error("selfId is required");
    this.selfId = selfId;
    this.leaseTimeoutMs = options.leaseTimeoutMs ?? 3_000;
    this.now = options.now ?? Date.now;
  }

  get snapshot(): PttSnapshot {
    return { ...this.snapshotValue };
  }

  subscribe(listener: PttListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  beginTransmit(): boolean {
    this.expireLease();
    if (this.snapshotValue.state !== "IDLE") {
      this.setState({ ...this.snapshotValue, rejectedStarts: this.snapshotValue.rejectedStarts + 1 }, "state");
      return false;
    }
    this.setState({ ...this.snapshotValue, state: "TRANSMITTING", speakerId: this.selfId, speakerName: null, lastPacketTimeMs: this.now() }, "state");
    return true;
  }

  endTransmit(): void {
    if (this.snapshotValue.state !== "TRANSMITTING" || this.snapshotValue.speakerId !== this.selfId) return;
    this.setState({ ...this.snapshotValue, state: "IDLE", speakerId: null, speakerName: null, lastPacketTimeMs: null }, "state");
  }

  receiveStart(senderId: string, senderName: string): boolean {
    const now = this.now();
    if (senderId === this.selfId) {
      this.setState({ ...this.snapshotValue, rejectedSelfEchoes: this.snapshotValue.rejectedSelfEchoes + 1 }, "self-echo");
      return false;
    }
    this.expireLease(now);
    const currentSpeaker = this.snapshotValue.speakerId;
    if (currentSpeaker && currentSpeaker !== senderId) {
      // A deterministic tie-break limits persistent simultaneous-start collisions.
      if (this.snapshotValue.state === "TRANSMITTING" && senderId.localeCompare(this.selfId) < 0) {
        this.setState({ ...this.snapshotValue, state: "RECEIVING", speakerId: senderId, speakerName: senderName, lastPacketTimeMs: now }, "collision-yield");
        return true;
      }
      this.setState({ ...this.snapshotValue, state: "CHANNEL_BUSY", rejectedStarts: this.snapshotValue.rejectedStarts + 1 }, "state");
      return false;
    }
    this.setState({ ...this.snapshotValue, state: "RECEIVING", speakerId: senderId, speakerName: senderName, lastPacketTimeMs: now }, "state");
    return true;
  }

  receivePacket(senderId: string, senderName: string): boolean {
    const now = this.now();
    if (senderId === this.selfId) {
      this.setState({ ...this.snapshotValue, rejectedSelfEchoes: this.snapshotValue.rejectedSelfEchoes + 1 }, "self-echo");
      return false;
    }
    this.expireLease(now);
    if (this.snapshotValue.speakerId && this.snapshotValue.speakerId !== senderId) {
      this.setState({ ...this.snapshotValue, state: "CHANNEL_BUSY", rejectedStarts: this.snapshotValue.rejectedStarts + 1 }, "state");
      return false;
    }
    this.setState({ ...this.snapshotValue, state: "RECEIVING", speakerId: senderId, speakerName: senderName, lastPacketTimeMs: now }, "state");
    return true;
  }

  receiveEnd(senderId: string): boolean {
    if (senderId === this.selfId || this.snapshotValue.speakerId !== senderId) return false;
    this.setState({ ...this.snapshotValue, state: "IDLE", speakerId: null, speakerName: null, lastPacketTimeMs: null }, "state");
    return true;
  }

  tick(): boolean {
    return this.expireLease();
  }

  private expireLease(now = this.now()): boolean {
    const { speakerId, lastPacketTimeMs } = this.snapshotValue;
    if (!speakerId || speakerId === this.selfId || lastPacketTimeMs === null) return false;
    if (now - lastPacketTimeMs <= this.leaseTimeoutMs) return false;
    this.setState({ ...this.snapshotValue, state: "IDLE", speakerId: null, speakerName: null, lastPacketTimeMs: null }, "lease-expired");
    return true;
  }

  private setState(snapshot: PttSnapshot, event: PttEvent): void {
    this.snapshotValue = snapshot;
    for (const listener of this.listeners) listener(this.snapshot, event);
  }
}
