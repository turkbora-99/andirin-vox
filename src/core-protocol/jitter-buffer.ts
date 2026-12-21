export type JitterFrame = {
  sequence: number;
  bytes: Uint8Array;
};

export type PlayoutFrame = {
  sequence: number;
  bytes: Uint8Array | null;
  lost: boolean;
};

/** Small bounded packet reorder buffer; missing frames are explicit PLC requests. */
export class FrameJitterBuffer {
  private readonly frames = new Map<number, Uint8Array>();
  private expectedSequence: number | null = null;
  private readonly maxFrames: number;
  private readonly maxFrameBytes: number;
  private droppedDuplicates = 0;
  private droppedLate = 0;
  private droppedOverflow = 0;

  constructor(maxFrames = 8, maxFrameBytes = 1200) {
    if (!Number.isInteger(maxFrames) || maxFrames < 2) throw new RangeError("maxFrames must be at least 2");
    this.maxFrames = maxFrames;
    this.maxFrameBytes = maxFrameBytes;
  }

  push(frame: JitterFrame): boolean {
    if (!Number.isInteger(frame.sequence) || frame.sequence < 0 || frame.sequence > 0xffffffff) return false;
    if (frame.bytes.length === 0 || frame.bytes.length > this.maxFrameBytes) return false;
    if (this.expectedSequence === null) this.expectedSequence = frame.sequence;
    if (frame.sequence < this.expectedSequence) {
      this.droppedLate += 1;
      return false;
    }
    if (this.frames.has(frame.sequence)) {
      this.droppedDuplicates += 1;
      return false;
    }
    if (this.frames.size >= this.maxFrames) {
      const farthest = Math.max(...this.frames.keys());
      if (frame.sequence >= farthest) {
        this.droppedOverflow += 1;
        return false;
      }
      this.frames.delete(farthest);
      this.droppedOverflow += 1;
    }
    this.frames.set(frame.sequence, frame.bytes.slice());
    return true;
  }

  pull(): PlayoutFrame | null {
    if (this.expectedSequence === null) return null;
    const sequence = this.expectedSequence;
    const bytes = this.frames.get(sequence) ?? null;
    this.frames.delete(sequence);
    this.expectedSequence += 1;
    return { sequence, bytes, lost: bytes === null };
  }

  get metrics() {
    return {
      bufferedFrames: this.frames.size,
      droppedDuplicates: this.droppedDuplicates,
      droppedLate: this.droppedLate,
      droppedOverflow: this.droppedOverflow,
    };
  }

  reset(): void {
    this.frames.clear();
    this.expectedSequence = null;
    this.droppedDuplicates = 0;
    this.droppedLate = 0;
    this.droppedOverflow = 0;
  }
}
