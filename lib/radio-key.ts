import * as Crypto from "expo-crypto";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";

export const MIN_COMMON_KEY_BYTES = 32;

export function getCommonKeyByteLength(secret: string) {
  return utf8ToBytes(secret.trim()).length;
}

export function hasValidCommonKey(secret: string) {
  return getCommonKeyByteLength(secret) >= MIN_COMMON_KEY_BYTES;
}

export async function generateCommonKey() {
  const bytes = await Crypto.getRandomBytesAsync(MIN_COMMON_KEY_BYTES);
  if (bytes.length !== MIN_COMMON_KEY_BYTES) throw new Error("Unexpected random byte count");
  return bytesToHex(bytes);
}
