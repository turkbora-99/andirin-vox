import type { NetworkMode } from "./network-mode";
import type { WanConnectionPhase, WanNetworkBinding, WifiStatus } from "../modules/vox-radio/src/VoxRadio.types";

export type WanDiagnosticsInput = {
  timestampUtc: string;
  appVersion: string;
  mode: NetworkMode;
  networkType: WifiStatus["networkType"];
  phase: WanConnectionPhase | null;
  errorClass: string | null;
  networkBinding: WanNetworkBinding | null;
  httpStatus: number | null;
  closeCode: number | null;
  errorCode: string | null;
  retryAttempt: number | null;
  relayPeerCount: number | null;
  verifiedPeerCount: number;
  apiBaseUrl: string;
  group: string;
  port: number;
  channel: number;
};

export type SafeWanDiagnostics = {
  timestampUtc: string;
  appVersion: string;
  mode: NetworkMode;
  networkType: WifiStatus["networkType"];
  phase: WanConnectionPhase | null;
  errorClass: string | null;
  networkBinding: WanNetworkBinding | null;
  httpStatus: number | null;
  closeCode: number | null;
  errorCode: string | null;
  retryAttempt: number | null;
  relayPeerCount: number | null;
  verifiedPeerCount: number;
  apiOrigin: string;
  scope: string;
};

const PHASES = new Set<WanConnectionPhase>([
  "PREPARING", "CONNECTING", "JOINING", "WAITING_FOR_PEER", "VERIFYING_PEER", "RETRYING", "READY", "ERROR",
]);
const NETWORK_TYPES = new Set<WifiStatus["networkType"]>(["WIFI", "MOBILE", "VPN", "ETHERNET", "OTHER", "NONE", "UNKNOWN"]);
const ERROR_CLASSES = new Set(["UnknownHostException", "SSLPeerUnverifiedException", "SSLException", "SocketTimeoutException", "ConnectException", "SocketException", "IOException", "WebSocketClosed", "NetworkError"]);
const NETWORK_BINDINGS = new Set<WanNetworkBinding>(["ACTIVE_NETWORK", "ACTIVE_NETWORK_DIRECT", "PROCESS_DEFAULT", "UNKNOWN"]);

function safeInteger(value: number | null, minimum: number, maximum: number): number | null {
  return value != null && Number.isInteger(value) && value >= minimum && value <= maximum ? value : null;
}

function safeOrigin(value: string): string {
  try {
    const url = new URL(value);
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) return "unavailable";
    return url.origin;
  } catch {
    return "unavailable";
  }
}

export function buildWanDiagnostics(input: WanDiagnosticsInput): SafeWanDiagnostics {
  let timestampUtc = "unknown";
  try { timestampUtc = new Date(input.timestampUtc).toISOString(); } catch { /* Keep a safe sentinel. */ }
  const appVersion = /^[A-Za-z0-9.+_-]{1,32}$/.test(input.appVersion) ? input.appVersion : "unknown";
  const phase = input.phase && PHASES.has(input.phase) ? input.phase : null;
  const errorClass = input.errorClass && ERROR_CLASSES.has(input.errorClass) ? input.errorClass : null;
  const networkBinding = input.networkBinding && NETWORK_BINDINGS.has(input.networkBinding) ? input.networkBinding : null;
  const errorCode = input.errorCode && /^[A-Za-z0-9_-]{1,40}$/.test(input.errorCode)
    ? input.errorCode.toUpperCase().replace(/-/g, "_")
    : null;
  const groupOctets = input.group.split(".").map(Number);
  const validGroup = /^(?:\d{1,3}\.){3}\d{1,3}$/.test(input.group)
    && groupOctets.length === 4
    && groupOctets.every((octet) => Number.isInteger(octet) && octet >= 0 && octet <= 255);
  const group = validGroup ? input.group : "unavailable";
  const port = safeInteger(input.port, 1, 65535);
  const channel = safeInteger(input.channel, 1, 8);

  return {
    timestampUtc,
    appVersion,
    mode: input.mode,
    networkType: NETWORK_TYPES.has(input.networkType) ? input.networkType : "UNKNOWN",
    phase,
    errorClass,
    networkBinding,
    httpStatus: safeInteger(input.httpStatus, 100, 599),
    closeCode: safeInteger(input.closeCode, 1000, 4999),
    errorCode,
    retryAttempt: safeInteger(input.retryAttempt, 0, 1_000_000),
    relayPeerCount: safeInteger(input.relayPeerCount, 0, 7),
    verifiedPeerCount: safeInteger(input.verifiedPeerCount, 0, 10_000) ?? 0,
    apiOrigin: safeOrigin(input.apiBaseUrl),
    scope: port == null || channel == null || group === "unavailable" ? "unavailable" : `${group}:${port}:${channel}`,
  };
}
