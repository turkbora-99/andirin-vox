import { PacketType } from "./codec";

const UINT32_MASK = 0xffff_ffff;
const UINT32_HALF = 0x8000_0000;
const WINDOW_SIZE = 32;
const MAX_TRACKED_STREAMS = 128;

/** Accepts bounded UDP reordering while rejecting duplicates and packets older than 32 frames. */
export class SequenceReplayWindow {
  private highest: number | null = null;
  private bitmap = 0;

  accept(sequence: number): boolean {
    if (!Number.isInteger(sequence) || sequence < 0 || sequence > UINT32_MASK) return false;
    if (this.highest === null) {
      this.highest = sequence;
      this.bitmap = 1;
      return true;
    }

    const forward = (sequence - this.highest) >>> 0;
    if (forward === 0) return false;
    if (forward < UINT32_HALF) {
      this.bitmap = forward >= WINDOW_SIZE ? 1 : ((this.bitmap << forward) | 1) >>> 0;
      this.highest = sequence;
      return true;
    }

    const behind = (this.highest - sequence) >>> 0;
    if (behind >= WINDOW_SIZE) return false;
    const bit = 1 << behind;
    if ((this.bitmap & bit) !== 0) return false;
    this.bitmap = (this.bitmap | bit) >>> 0;
    return true;
  }
}

/** Tracks one replay window per authenticated sender/session/type stream. */
export class PacketReplayGuard {
  private readonly windows = new Map<string, SequenceReplayWindow>();

  accept(senderId: string, sessionId: number, type: PacketType, sequence: number): boolean {
    if (!senderId.trim() || !Number.isInteger(sessionId) || sessionId < 0 || sessionId > UINT32_MASK) return false;
    const key = JSON.stringify([senderId, sessionId, type]);
    let window = this.windows.get(key);
    if (!window) {
      window = new SequenceReplayWindow();
      this.windows.set(key, window);
    } else {
      this.windows.delete(key);
      this.windows.set(key, window);
    }

    const accepted = window.accept(sequence);
    while (this.windows.size > MAX_TRACKED_STREAMS) {
      const oldest = this.windows.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.windows.delete(oldest);
    }
    return accepted;
  }

  reset(): void {
    this.windows.clear();
  }
}
