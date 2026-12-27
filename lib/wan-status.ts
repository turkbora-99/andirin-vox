import type { VoxRadioStatus } from "../modules/vox-radio/src/VoxRadio.types";

export function hasVerifiedRadioPeer(status: Pick<VoxRadioStatus, "connected" | "verifiedPeerCount">): boolean {
  return status.connected && Number.isInteger(status.verifiedPeerCount) && (status.verifiedPeerCount ?? 0) > 0;
}

export function shouldUpdateConnectionDetail(status: VoxRadioStatus): boolean {
  if (status.state === "CONNECTING" || status.state === "ERROR") return true;
  return status.state === "IDLE"
    && status.speakerId == null
    && /^(?:WAN|LAN|HYBRID|Multicast|WSS|Varsayılan ağ|Yerel multicast)/.test(status.detail);
}
