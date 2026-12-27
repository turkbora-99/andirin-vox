import { utf8ToBytes } from "@noble/hashes/utils";

export const NETWORK_MODES = ["LAN", "WAN", "HYBRID"] as const;

export type NetworkMode = (typeof NETWORK_MODES)[number];

export type WanRelayTransportBridge = {
  getTransportCapabilities?: () => { wanRelay?: unknown };
  startWanSession?: (...args: [string, number, number, string, string, string, boolean, string]) => Promise<boolean>;
};

export type SharedChannelConfig = {
  format: "andirinvox-channel-config";
  version: 2;
  group: string;
  port: number;
  channel: number;
  secret: string;
  encryptionEnabled: boolean;
  networkMode: NetworkMode;
};

const CONFIG_FORMAT = "andirinvox-channel-config" as const;

export function isNetworkMode(value: unknown): value is NetworkMode {
  return value === "LAN" || value === "WAN" || value === "HYBRID";
}

export function normalizeNetworkMode(value: unknown): NetworkMode {
  return isNetworkMode(value) ? value : "WAN";
}

/** Older releases persisted Wi-Fi settings without a mode field, so preserve their LAN behavior. */
export function normalizePersistedNetworkMode(value: unknown): NetworkMode {
  return value == null ? "LAN" : normalizeNetworkMode(value);
}

export function requiresWanRelay(mode: NetworkMode): boolean {
  return mode === "WAN" || mode === "HYBRID";
}

export function requiresWanRelayAvailability(mode: NetworkMode): boolean {
  return mode === "WAN";
}

export function requiresEncryption(mode: NetworkMode): boolean {
  return requiresWanRelay(mode);
}

export function hasAvailableWanRelayTransport(bridge: WanRelayTransportBridge | null | undefined): boolean {
  if (!bridge || typeof bridge.getTransportCapabilities !== "function" || typeof bridge.startWanSession !== "function") return false;
  try {
    return bridge.getTransportCapabilities().wanRelay === true;
  } catch {
    return false;
  }
}

export function serializeSharedChannelConfig(config: Omit<SharedChannelConfig, "format" | "version">): string {
  return JSON.stringify({ format: CONFIG_FORMAT, version: 2, ...config } satisfies SharedChannelConfig);
}

export function parseSharedChannelConfig(input: string): Omit<SharedChannelConfig, "format" | "version"> {
  const parsed: unknown = JSON.parse(input);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("JSON nesnesi bekleniyor.");
  const value = parsed as Record<string, unknown>;
  if (value.format !== CONFIG_FORMAT || (value.version !== 1 && value.version !== 2)) {
    throw new Error("Andırın VOX yapılandırma kodu değil.");
  }
  if (typeof value.group !== "string" || !isValidMulticastAddress(value.group)) {
    throw new Error("Multicast grubu geçersiz.");
  }
  if (typeof value.port !== "number" || !Number.isInteger(value.port) || value.port < 1024 || value.port > 65535) {
    throw new Error("Port 1024–65535 olmalı.");
  }
  if (typeof value.channel !== "number" || ![1, 2, 3, 4, 5, 6, 7, 8].includes(value.channel)) {
    throw new Error("Kanal 1–8 olmalı.");
  }
  if (typeof value.secret !== "string" || (value.secret.trim().length > 0 && utf8ToBytes(value.secret.trim()).length < 32)) {
    throw new Error("Anahtar boş veya en az 32 UTF-8 bayt olmalı.");
  }
  if (typeof value.encryptionEnabled !== "boolean") {
    throw new Error("Şifreleme seçeneği eksik veya geçersiz.");
  }

  const networkMode: NetworkMode = value.version === 1 ? "LAN" : (() => {
    if (!isNetworkMode(value.networkMode)) throw new Error("Ağ modu eksik veya geçersiz.");
    return value.networkMode;
  })();
  if (requiresEncryption(networkMode) && value.encryptionEnabled !== true) {
    throw new Error("WAN ve HYBRID modlarında AES-GCM şifreleme zorunludur.");
  }

  return {
    group: value.group,
    port: value.port,
    channel: value.channel,
    secret: value.secret,
    encryptionEnabled: value.encryptionEnabled,
    networkMode,
  };
}

function isValidMulticastAddress(value: string): boolean {
  const parts = value.trim().split(".");
  if (parts.length !== 4) return false;
  const octets = parts.map((part) => (/^\d+$/.test(part) ? Number(part) : Number.NaN));
  if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return false;
  return octets[0] >= 224 && octets[0] <= 239;
}
