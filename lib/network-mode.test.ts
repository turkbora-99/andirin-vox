import { describe, expect, it } from "vitest";

import {
  hasAvailableWanRelayTransport,
  normalizeNetworkMode,
  normalizePersistedNetworkMode,
  parseSharedChannelConfig,
  requiresEncryption,
  requiresWanRelayAvailability,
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
  it("defaults missing or invalid persisted modes to WAN while preserving explicit LAN", () => {
    expect(normalizeNetworkMode(undefined)).toBe("WAN");
    expect(normalizeNetworkMode("other")).toBe("WAN");
    expect(normalizeNetworkMode("LAN")).toBe("LAN");
    expect(normalizeNetworkMode("HYBRID")).toBe("HYBRID");
  });

  it("preserves legacy Wi-Fi behavior when a saved profile has no network mode", () => {
    expect(normalizePersistedNetworkMode(undefined)).toBe("LAN");
    expect(normalizePersistedNetworkMode(null)).toBe("LAN");
    expect(normalizePersistedNetworkMode("WAN")).toBe("WAN");
    expect(normalizePersistedNetworkMode("invalid")).toBe("WAN");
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

  it("requires a WAN relay for WAN and allows HYBRID to fall back to LAN", () => {
    expect(requiresWanRelayAvailability("WAN")).toBe(true);
    expect(requiresWanRelayAvailability("HYBRID")).toBe(false);
    expect(requiresWanRelayAvailability("LAN")).toBe(false);
  });

  it("accepts WAN relay only when the native bridge advertises and starts the relay", () => {
    const relayBridge = {
      getTransportCapabilities: () => ({ wanRelay: true }),
      startWanSession: async () => true,
    };
    expect(hasAvailableWanRelayTransport(relayBridge)).toBe(true);
    expect(hasAvailableWanRelayTransport({})).toBe(false);
    expect(hasAvailableWanRelayTransport({ getTransportCapabilities: () => ({ wanRelay: true }) })).toBe(false);
    expect(hasAvailableWanRelayTransport({ getTransportCapabilities: () => ({ wanRelay: false }), startWanSession: async () => true })).toBe(false);
  });
});
