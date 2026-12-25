import { Platform } from "react-native";

import type { LocalHotspot, LocalWifiStatus, VoxRadioEvents, VoxRadioTransportCapabilities, WifiStatus } from "@/modules/vox-radio/src/VoxRadio.types";

type NativeRadioBridge = {
  startSession: (group: string, port: number, channel: number, secret: string, senderId: string, senderName: string, encryptionEnabled: boolean) => Promise<boolean>;
  getTransportCapabilities?: () => VoxRadioTransportCapabilities;
  startWanSession?: (group: string, port: number, channel: number, secret: string, senderId: string, senderName: string, encryptionEnabled: boolean, transportOptionsJson: string) => Promise<boolean>;
  startWebRtcSession?: (group: string, port: number, channel: number, secret: string, senderId: string, senderName: string, encryptionEnabled: boolean, transportOptionsJson: string) => Promise<boolean>;
  pressToTalk: () => void;
  releaseToTalk: () => void;
  sendText: (text: string) => boolean;
  sendLocation: (latitude: number, longitude: number, accuracyM: number, altitudeM: number) => boolean;
  startLiveLocation: () => void;
  stopLiveLocation: () => void;
  stopSession: () => void;
  getStatus: () => { state: string; speakerId: string | null; speakerName: string | null };
  startLocalHotspot: () => Promise<LocalHotspot>;
  stopLocalHotspot: () => LocalHotspot;
  getWifiStatus: () => LocalWifiStatus;
  getNetworkStatus: () => WifiStatus;
  addListener: <K extends keyof VoxRadioEvents>(eventName: K, listener: (event: VoxRadioEvents[K] extends (payload: infer T) => void ? T : never) => void) => { remove: () => void };
};

let cached: NativeRadioBridge | null | undefined;

export function getNativeRadio(): NativeRadioBridge | null {
  if (Platform.OS !== "android") return null;
  if (cached !== undefined) return cached;
  try {
    cached = (require("@/modules/vox-radio").default ?? null) as NativeRadioBridge | null;
  } catch {
    // Expo Go and Web Preview intentionally do not provide the Android PTT native module.
    cached = null;
  }
  return cached;
}

export function hasNativeRadio(): boolean {
  return Platform.OS === "android" && getNativeRadio() !== null;
}
