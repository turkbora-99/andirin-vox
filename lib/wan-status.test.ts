import { describe, expect, it } from "vitest";

import { hasVerifiedRadioPeer, shouldUpdateConnectionDetail } from "./wan-status";
import type { VoxRadioStatus } from "../modules/vox-radio/src/VoxRadio.types";

function status(overrides: Partial<VoxRadioStatus> = {}): VoxRadioStatus {
  return {
    state: "CONNECTING",
    detail: "WSS rölesine katıldı; eş istasyonu bekleniyor",
    speakerId: null,
    speakerName: null,
    channel: 1,
    connected: true,
    phase: "WAITING_FOR_PEER",
    verifiedPeerCount: 0,
    ...overrides,
  };
}

describe("WAN connection status semantics", () => {
  it("does not consider a connected WebSocket or joined relay room a radio-ready peer", () => {
    expect(hasVerifiedRadioPeer(status())).toBe(false);
    expect(hasVerifiedRadioPeer(status({ phase: "VERIFYING_PEER", relayPeerCount: 1, verifiedPeerCount: 0 }))).toBe(false);
  });

  it("requires an active service and at least one HMAC-verified peer", () => {
    expect(hasVerifiedRadioPeer(status({ state: "IDLE", phase: "READY", verifiedPeerCount: 1 }))).toBe(true);
    expect(hasVerifiedRadioPeer(status({ connected: false, verifiedPeerCount: 1 }))).toBe(false);
    expect(hasVerifiedRadioPeer(status({ verifiedPeerCount: Number.NaN }))).toBe(false);
  });

  it("preserves fatal connection details and ignores PTT-only channel labels", () => {
    expect(shouldUpdateConnectionDetail(status({ state: "ERROR", detail: "HTTP 404 · endpoint missing" }))).toBe(true);
    expect(shouldUpdateConnectionDetail(status({ state: "TRANSMITTING", detail: "AV-12345" }))).toBe(false);
    expect(shouldUpdateConnectionDetail(status({ state: "IDLE", detail: "Kanal 1" }))).toBe(false);
    expect(shouldUpdateConnectionDetail(status({ state: "CONNECTING", detail: "WSS yeniden bağlanıyor" }))).toBe(true);
  });
});
