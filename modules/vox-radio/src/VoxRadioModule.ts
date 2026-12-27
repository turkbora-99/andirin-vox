import { NativeModule, requireNativeModule } from "expo";

import type { LocalWifiStatus, WanConnectionPhase, VoxRadioEvents, VoxRadioMessage, VoxRadioLocation, VoxRadioSessionConfig, VoxRadioStatus, VoxRadioTransportCapabilities, WifiStatus } from "./VoxRadio.types";

declare class VoxRadioModule extends NativeModule<VoxRadioEvents> {
  startSession(group: string, port: number, channel: number, secret: string, senderId: string, senderName: string, encryptionEnabled: boolean): Promise<boolean>;
  getTransportCapabilities?(): VoxRadioTransportCapabilities;
  startWanSession?(group: string, port: number, channel: number, secret: string, senderId: string, senderName: string, encryptionEnabled: boolean, transportOptionsJson: string): Promise<boolean>;
  startWebRtcSession?(group: string, port: number, channel: number, secret: string, senderId: string, senderName: string, encryptionEnabled: boolean, transportOptionsJson: string): Promise<boolean>;
  getWifiStatus(): LocalWifiStatus;
  getNetworkStatus(): WifiStatus;
  pressToTalk(): void;
  releaseToTalk(): void;
  sendText(text: string): boolean;
  sendLocation(latitude: number, longitude: number, accuracyM: number, altitudeM: number): boolean;
  stopSession(): void;
  getStatus(): { state: string; speakerId: string | null; speakerName: string | null };
}

const nativeModule = requireNativeModule<VoxRadioModule>("VoxRadio");

export default nativeModule;
export type { LocalWifiStatus, WanConnectionPhase, VoxRadioEvents, VoxRadioMessage, VoxRadioLocation, VoxRadioSessionConfig, VoxRadioStatus, VoxRadioTransportCapabilities, WifiStatus };
