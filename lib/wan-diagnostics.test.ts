import { describe, expect, it } from "vitest";

import { buildWanDiagnostics, type WanDiagnosticsInput } from "./wan-diagnostics";

const validInput: WanDiagnosticsInput = {
  timestampUtc: "2026-12-27T10:00:00.000Z",
  appVersion: "1.0.12",
  mode: "WAN",
  networkType: "MOBILE",
  phase: "RETRYING",
  errorClass: "SocketException",
  networkBinding: "ACTIVE_NETWORK",
  httpStatus: 503,
  closeCode: 1006,
  errorCode: "network-changed",
  retryAttempt: 3,
  relayPeerCount: 1,
  verifiedPeerCount: 0,
  apiBaseUrl: "https://relay.example.test/api/private?token=hidden",
  group: "239.255.42.1",
  port: 42190,
  channel: 3,
};

describe("WAN diagnostics allowlist", () => {
  it("keeps only approved diagnostics and strips API paths and query strings", () => {
    const inputWithSecrets = Object.assign({}, validInput, {
      secret: "must-not-leak",
      roomId: "must-not-leak",
      roomProof: "must-not-leak",
      message: "must-not-leak",
    });
    const diagnostics = buildWanDiagnostics(inputWithSecrets);
    expect(diagnostics).toEqual({
      timestampUtc: "2026-12-27T10:00:00.000Z",
      appVersion: "1.0.12",
      mode: "WAN",
      networkType: "MOBILE",
      phase: "RETRYING",
      errorClass: "SocketException",
      networkBinding: "ACTIVE_NETWORK",
      httpStatus: 503,
      closeCode: 1006,
      errorCode: "NETWORK_CHANGED",
      retryAttempt: 3,
      relayPeerCount: 1,
      verifiedPeerCount: 0,
      apiOrigin: "https://relay.example.test",
      scope: "239.255.42.1:42190:3",
    });
    const serialized = JSON.stringify(diagnostics);
    expect(serialized).not.toContain("must-not-leak");
    expect(serialized).not.toContain("token=");
    expect(Object.keys(diagnostics).sort()).toEqual([
      "apiOrigin", "appVersion", "closeCode", "errorClass", "errorCode", "httpStatus", "mode", "networkBinding", "networkType", "phase", "relayPeerCount", "retryAttempt", "scope", "timestampUtc", "verifiedPeerCount",
    ]);
  });

  it("allows the safe direct active-network binding label", () => {
    const diagnostics = buildWanDiagnostics({ ...validInput, networkBinding: "ACTIVE_NETWORK_DIRECT" });
    expect(diagnostics.networkBinding).toBe("ACTIVE_NETWORK_DIRECT");
  });

  it("replaces invalid scope, URL, error codes, and counters with safe values", () => {
    const diagnostics = buildWanDiagnostics({
      ...validInput,
      apiBaseUrl: "https://user:password@relay.example.test/path?roomProof=secret",
      group: "999.255.42.1",
      port: 70_000,
      channel: 9,
      httpStatus: 999,
      closeCode: 42,
      errorClass: "SocketException host=secret",
      networkBinding: "must-not-leak" as never,
      errorCode: "roomProof=secret",
      retryAttempt: -1,
      relayPeerCount: 100,
      verifiedPeerCount: -1,
    });
    expect(diagnostics.apiOrigin).toBe("unavailable");
    expect(diagnostics.scope).toBe("unavailable");
    expect(diagnostics.httpStatus).toBeNull();
    expect(diagnostics.closeCode).toBeNull();
    expect(diagnostics.errorClass).toBeNull();
    expect(diagnostics.networkBinding).toBeNull();
    expect(diagnostics.errorCode).toBeNull();
    expect(diagnostics.retryAttempt).toBeNull();
    expect(diagnostics.relayPeerCount).toBeNull();
    expect(diagnostics.verifiedPeerCount).toBe(0);
  });
});
