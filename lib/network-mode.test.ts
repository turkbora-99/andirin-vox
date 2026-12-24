import { describe, expect, it } from "vitest";

import {
  hasAvailableWebRtcTransport,
  normalizeNetworkMode,
  parseSharedChannelConfig,
  requiresEncryption,
  requiresWebRtcAvailability,
  serializeSharedChannelConfig,
} from "./network-mode";

const config = {
  group: "239.255.42.1",
  port: 42190,
  channel: 3,
  secret: "andirin-vox-test-key-32-byte-minimum",
  encryptionEnabled: false,
  networkMode: "LAN" as const,
};

describe("radio network mode and shared config migration", () => {
  it("defaults missing or invalid persisted modes to LAN", () => {
    expect(normalizeNetworkMode(undefined)).toBe("LAN");
    expect(normalizeNetworkMode("other")).toBe("LAN");
    expect(normalizeNetworkMode("HYBRID")).toBe("HYBRID");
  });

  it("exports and imports version 2 with the network mode", () => {
    const encoded = serializeSharedChannelConfig({ ...config, networkMode: "WAN", encryptionEnabled: true });
    expect(JSON.parse(encoded)).toMatchObject({ version: 2, networkMode: "WAN" });
    expect(parseSharedChannelConfig(encoded)).toMatchObject({ networkMode: "WAN", encryptionEnabled: true });
  });

  it("migrates version 1 config to LAN regardless of a stray networkMode field", () => {
    const v1 = JSON.stringify({ format: "andirinvox-channel-config", version: 1, ...config, networkMode: "WAN" });
    expect(parseSharedChannelConfig(v1)).toMatchObject({ networkMode: "LAN", encryptionEnabled: false });
  });

  it("rejects absent or invalid version 2 modes", () => {
    const { networkMode: _networkMode, ...configWithoutMode } = config;
    const missing = { format: "andirinvox-channel-config", version: 2, ...configWithoutMode };
    const invalid = { ...missing, networkMode: "MESH" };
    expect(() => parseSharedChannelConfig(JSON.stringify(missing))).toThrow(/Ağ modu/);
    expect(() => parseSharedChannelConfig(JSON.stringify(invalid))).toThrow(/Ağ modu/);
  });

  it.each(["WAN", "HYBRID"] as const)("requires AES-GCM for %s", (networkMode) => {
    expect(requiresEncryption(networkMode)).toBe(true);
    const v2 = serializeSharedChannelConfig({ ...config, networkMode, encryptionEnabled: false });
    expect(() => parseSharedChannelConfig(v2)).toThrow(/AES-GCM/);
  });

  it("requires WebRTC capability for WAN but allows HYBRID to fall back to LAN", () => {
    expect(requiresWebRtcAvailability("WAN")).toBe(true);
    expect(requiresWebRtcAvailability("HYBRID")).toBe(false);
    expect(requiresWebRtcAvailability("LAN")).toBe(false);
  });

  it("accepts WebRTC only when the native bridge reports capability and can start it", () => {
    const readyBridge = {
      getTransportCapabilities: () => ({ webRtc: true }),
      startWebRtcSession: async () => true,
    };
    expect(hasAvailableWebRtcTransport(readyBridge)).toBe(true);
    expect(hasAvailableWebRtcTransport({})).toBe(false);
    expect(hasAvailableWebRtcTransport({ getTransportCapabilities: () => ({ webRtc: true }) })).toBe(false);
    expect(hasAvailableWebRtcTransport({ getTransportCapabilities: () => ({ webRtc: false }), startWebRtcSession: async () => true })).toBe(false);
    expect(hasAvailableWebRtcTransport({ getTransportCapabilities: () => { throw new Error("native error"); }, startWebRtcSession: async () => true })).toBe(false);
  });
});
