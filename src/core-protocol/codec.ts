import { gcm } from "@noble/ciphers/aes.js";
import { hmac } from "@noble/hashes/hmac";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToUtf8, utf8ToBytes } from "@noble/hashes/utils";

export enum PacketType {
  START = 1,
  AUDIO = 2,
  END = 3,
  HEARTBEAT = 4,
  TEXT = 5,
  LOCATION = 6,
}

export type VoxPacket = {
  type: PacketType;
  channel: number;
  sequence: number;
  sessionId: number;
  timestampMs: number;
  senderId: string;
  payload: Uint8Array;
  encrypted?: boolean;
};

export type SharedLocation = {
  latitude: number;
  longitude: number;
  accuracyM: number | null;
  altitudeM: number | null;
};

export type PacketErrorCode = "short_packet" | "magic" | "version" | "type" | "length" | "channel" | "sender" | "hmac" | "payload" | "encryption";

export class PacketError extends Error {
  constructor(readonly code: PacketErrorCode, message: string) {
    super(message);
    this.name = "PacketError";
  }
}

export const PACKET_LIMITS = {
  headerBytes: 20,
  tagBytes: 16,
  maxBytes: 1200,
  maxSenderBytes: 32,
  maxTextBytes: 512,
  minSecretBytes: 32,
  gcmNonceBytes: 12,
  gcmTagBytes: 16,
} as const;

const MAGIC_A = 0x56;
const MAGIC_B = 0x58;
const CLEAR_VERSION = 2;
const ENCRYPTED_VERSION = 3;
const VALID_TYPES = new Set<number>(Object.values(PacketType).filter((value) => typeof value === "number") as number[]);

function assertSecret(secret: string): Uint8Array {
  const key = utf8ToBytes(secret);
  if (key.length < PACKET_LIMITS.minSecretBytes) {
    throw new PacketError("hmac", "Kanal anahtarı en az 32 UTF-8 bayt olmalıdır.");
  }
  return key;
}

function constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  let mismatch = 0;
  for (let index = 0; index < left.length; index += 1) mismatch |= (left[index] ?? 0) ^ (right[index] ?? 0);
  return mismatch === 0;
}

function validateChannel(channel: number): void {
  if (!Number.isInteger(channel) || channel < 1 || channel > 15) {
    throw new PacketError("channel", "Kanal numarası 1–15 arasında olmalıdır.");
  }
}

export function encodePacket(packet: VoxPacket, secret: string, encryptionEnabled = false): Uint8Array {
  const key = assertSecret(secret);
  validateChannel(packet.channel);
  if (!VALID_TYPES.has(packet.type)) throw new PacketError("type", "Desteklenmeyen paket türü.");
  if (!Number.isInteger(packet.sequence) || packet.sequence < 0 || packet.sequence > 0xffffffff) {
    throw new PacketError("length", "Sıra numarası 32 bit unsigned aralığında olmalıdır.");
  }
  if (!Number.isInteger(packet.sessionId) || packet.sessionId < 0 || packet.sessionId > 0xffffffff) {
    throw new PacketError("length", "Oturum kimliği 32 bit unsigned aralığında olmalıdır.");
  }
  if (!Number.isSafeInteger(packet.timestampMs) || packet.timestampMs < 0 || Math.floor(packet.timestampMs / 1000) > 0xffffffff) {
    throw new PacketError("length", "Paket zaman damgası geçersiz.");
  }
  const timestampSeconds = Math.floor(packet.timestampMs / 1000);
  const sender = utf8ToBytes(packet.senderId.trim());
  if (sender.length === 0 || sender.length > PACKET_LIMITS.maxSenderBytes) {
    throw new PacketError("sender", "Gönderen kimliği 1–32 UTF-8 bayt olmalıdır.");
  }
  const payload = packet.payload;
  const wirePayloadLength = payload.length + (encryptionEnabled ? PACKET_LIMITS.gcmNonceBytes + PACKET_LIMITS.gcmTagBytes : 0);
  const length = PACKET_LIMITS.headerBytes + sender.length + wirePayloadLength + PACKET_LIMITS.tagBytes;
  if (length > PACKET_LIMITS.maxBytes || wirePayloadLength > 0xffff) {
    throw new PacketError("length", "Paket güvenli UDP boyut sınırını aşıyor.");
  }

  const signedBytes = new Uint8Array(length - PACKET_LIMITS.tagBytes);
  const view = new DataView(signedBytes.buffer);
  signedBytes[0] = MAGIC_A;
  signedBytes[1] = MAGIC_B;
  signedBytes[2] = encryptionEnabled ? ENCRYPTED_VERSION : CLEAR_VERSION;
  signedBytes[3] = packet.type;
  signedBytes[4] = packet.channel;
  view.setUint32(5, packet.sequence, false);
  view.setUint32(9, timestampSeconds, false);
  view.setUint32(13, packet.sessionId, false);
  signedBytes[17] = sender.length;
  view.setUint16(18, wirePayloadLength, false);
  signedBytes.set(sender, PACKET_LIMITS.headerBytes);
  const payloadOffset = PACKET_LIMITS.headerBytes + sender.length;
  if (encryptionEnabled) {
    const webCrypto = globalThis.crypto;
    if (!webCrypto?.getRandomValues) throw new PacketError("encryption", "Güvenli rastgele nonce üretimi kullanılamıyor.");
    const nonce = webCrypto.getRandomValues(new Uint8Array(PACKET_LIMITS.gcmNonceBytes));
    const aesKey = sha256(key);
    try {
      const aad = signedBytes.subarray(0, payloadOffset);
      const sealed = gcm(aesKey, nonce, aad).encrypt(payload);
      signedBytes.set(nonce, payloadOffset);
      signedBytes.set(sealed, payloadOffset + nonce.length);
    } catch {
      throw new PacketError("encryption", "AES-GCM paket şifrelemesi başarısız.");
    } finally { aesKey.fill(0); }
  } else {
    signedBytes.set(payload, payloadOffset);
  }

  const tag = hmac(sha256, key, signedBytes).slice(0, PACKET_LIMITS.tagBytes);
  const packetBytes = new Uint8Array(length);
  packetBytes.set(signedBytes);
  packetBytes.set(tag, signedBytes.length);
  return packetBytes;
}

export function decodePacket(packetBytes: Uint8Array, secret: string, encryptionEnabled = false): VoxPacket {
  const key = assertSecret(secret);
  if (packetBytes.length < PACKET_LIMITS.headerBytes + 1 + PACKET_LIMITS.tagBytes) {
    throw new PacketError("short_packet", "Paket başlığı veya doğrulama etiketi eksik.");
  }
  if (packetBytes.length > PACKET_LIMITS.maxBytes) throw new PacketError("length", "Paket boyutu üst sınırı aşıyor.");
  if (packetBytes[0] !== MAGIC_A || packetBytes[1] !== MAGIC_B) throw new PacketError("magic", "Paket imzası tanınmadı.");
  const version = packetBytes[2];
  if (version !== CLEAR_VERSION && version !== ENCRYPTED_VERSION) throw new PacketError("version", "Protokol sürümü desteklenmiyor.");
  if ((version === ENCRYPTED_VERSION) !== encryptionEnabled) throw new PacketError("encryption", "İstasyonların şifreleme ayarı eşleşmiyor.");

  const type = packetBytes[3] ?? 0;
  if (!VALID_TYPES.has(type)) throw new PacketError("type", "Paket türü tanınmıyor.");
  const channel = packetBytes[4] ?? 0;
  validateChannel(channel);
  const view = new DataView(packetBytes.buffer, packetBytes.byteOffset, packetBytes.byteLength);
  const sequence = view.getUint32(5, false);
  const timestampMs = view.getUint32(9, false) * 1000;
  const sessionId = view.getUint32(13, false);
  const senderLength = packetBytes[17] ?? 0;
  const payloadLength = view.getUint16(18, false);
  if (senderLength < 1 || senderLength > PACKET_LIMITS.maxSenderBytes) throw new PacketError("sender", "Gönderen uzunluğu geçersiz.");
  const signedLength = PACKET_LIMITS.headerBytes + senderLength + payloadLength;
  if (signedLength + PACKET_LIMITS.tagBytes !== packetBytes.length) throw new PacketError("length", "Başlıktaki uzunluklar paket boyutuyla uyuşmuyor.");

  const signedBytes = packetBytes.subarray(0, signedLength);
  const expectedTag = hmac(sha256, key, signedBytes).subarray(0, PACKET_LIMITS.tagBytes);
  const receivedTag = packetBytes.subarray(signedLength);
  if (!constantTimeEqual(expectedTag, receivedTag)) throw new PacketError("hmac", "Kanal HMAC doğrulaması başarısız.");

  const senderBytes = packetBytes.subarray(PACKET_LIMITS.headerBytes, PACKET_LIMITS.headerBytes + senderLength);
  let senderId: string;
  try {
    senderId = bytesToUtf8(senderBytes);
  } catch {
    throw new PacketError("sender", "Gönderen kimliği geçerli UTF-8 değil.");
  }
  if (!senderId.trim()) throw new PacketError("sender", "Gönderen kimliği boş olamaz.");
  const payloadOffset = PACKET_LIMITS.headerBytes + senderLength;
  let payload = packetBytes.slice(payloadOffset, signedLength);
  if (version === ENCRYPTED_VERSION) {
    if (payload.length < PACKET_LIMITS.gcmNonceBytes + PACKET_LIMITS.gcmTagBytes) throw new PacketError("encryption", "Şifreli payload çok kısa.");
    const nonce = payload.subarray(0, PACKET_LIMITS.gcmNonceBytes);
    const sealed = payload.subarray(PACKET_LIMITS.gcmNonceBytes);
    const aesKey = sha256(key);
    try {
      payload = new Uint8Array(gcm(aesKey, nonce, packetBytes.subarray(0, payloadOffset)).decrypt(sealed));
    } catch {
      throw new PacketError("encryption", "AES-GCM doğrulaması başarısız; paket veya anahtar yanlış.");
    } finally { aesKey.fill(0); }
  }
  return { type: type as PacketType, channel, sequence, sessionId, timestampMs, senderId, payload, encrypted: version === ENCRYPTED_VERSION };
}

export function encodeTextPayload(text: string): Uint8Array {
  const payload = utf8ToBytes(text.trim());
  if (payload.length === 0 || payload.length > PACKET_LIMITS.maxTextBytes) {
    throw new PacketError("payload", "Mesaj 1–512 UTF-8 bayt arasında olmalıdır.");
  }
  return payload;
}

export function decodeTextPayload(payload: Uint8Array): string {
  if (payload.length === 0 || payload.length > PACKET_LIMITS.maxTextBytes) {
    throw new PacketError("payload", "Metin yükünün boyutu geçersiz.");
  }
  try {
    return bytesToUtf8(payload);
  } catch {
    throw new PacketError("payload", "Metin yükü geçerli UTF-8 değil.");
  }
}

export function encodeLocationPayload(location: SharedLocation): Uint8Array {
  const { latitude, longitude, accuracyM, altitudeM } = location;
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) throw new PacketError("payload", "Enlem −90 ile 90 arasında olmalıdır.");
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) throw new PacketError("payload", "Boylam −180 ile 180 arasında olmalıdır.");
  if (accuracyM !== null && (!Number.isFinite(accuracyM) || accuracyM < 0 || accuracyM > 100_000)) throw new PacketError("payload", "Konum doğruluğu geçersiz.");
  if (altitudeM !== null && (!Number.isFinite(altitudeM) || altitudeM < -1_000 || altitudeM > 10_000)) throw new PacketError("payload", "Rakım geçersiz.");

  const payload = new Uint8Array(24);
  const view = new DataView(payload.buffer);
  view.setFloat64(0, latitude, false);
  view.setFloat64(8, longitude, false);
  view.setFloat32(16, accuracyM ?? -1, false);
  view.setFloat32(20, altitudeM ?? Number.NaN, false);
  return payload;
}

export function decodeLocationPayload(payload: Uint8Array): SharedLocation {
  if (payload.length !== 24) throw new PacketError("payload", "Konum yükü 24 bayt olmalıdır.");
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const latitude = view.getFloat64(0, false);
  const longitude = view.getFloat64(8, false);
  const accuracy = view.getFloat32(16, false);
  const altitude = view.getFloat32(20, false);
  const result: SharedLocation = {
    latitude,
    longitude,
    accuracyM: accuracy < 0 ? null : accuracy,
    altitudeM: Number.isNaN(altitude) ? null : altitude,
  };
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180 || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    throw new PacketError("payload", "Koordinat yükü geçersiz.");
  }
  if (accuracy !== -1 && (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > 100_000)) {
    throw new PacketError("payload", "Konum doğruluğu geçersiz.");
  }
  if (!Number.isNaN(altitude) && (!Number.isFinite(altitude) || altitude < -1_000 || altitude > 10_000)) {
    throw new PacketError("payload", "Doğruluk/rakım yükü geçersiz.");
  }
  return result;
}

export function secretToBytes(secret: string): Uint8Array {
  return assertSecret(secret);
}
