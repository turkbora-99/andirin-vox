import { describe, expect, it, vi } from "vitest";

vi.mock("expo-crypto", () => ({
  getRandomBytesAsync: vi.fn(async (byteCount: number) => new Uint8Array(byteCount).fill(0xa5)),
}));

import { generateCommonKey, getCommonKeyByteLength, hasValidCommonKey, MIN_COMMON_KEY_BYTES } from "./radio-key";

describe("common channel key", () => {
  it("validates the trimmed UTF-8 byte threshold", () => {
    expect(getCommonKeyByteLength("a".repeat(31))).toBe(31);
    expect(hasValidCommonKey("a".repeat(31))).toBe(false);
    expect(getCommonKeyByteLength("a".repeat(32))).toBe(32);
    expect(hasValidCommonKey("a".repeat(32))).toBe(true);
    expect(getCommonKeyByteLength("ş".repeat(16))).toBe(MIN_COMMON_KEY_BYTES);
    expect(getCommonKeyByteLength(`  ${"a".repeat(32)}  `)).toBe(32);
  });

  it("requests and encodes exactly 32 cryptographically random bytes", async () => {
    const key = await generateCommonKey();

    expect(key).toBe("a5".repeat(32));
    expect(key).toMatch(/^(?:[0-9a-f]{2}){32}$/);
    expect(getCommonKeyByteLength(key)).toBe(MIN_COMMON_KEY_BYTES * 2);
    expect(hasValidCommonKey(key)).toBe(true);
  });
});
