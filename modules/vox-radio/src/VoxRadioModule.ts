import { NativeModule, requireNativeModule } from "expo";

import type { VoxRadioEvents, VoxRadioMessage, VoxRadioLocation, VoxRadioSessionConfig, VoxRadioStatus, VoxRadioTransportCapabilities } from "./VoxRadio.types";

declare class VoxRadioModule extends NativeModule<VoxRadioEvents> {
  startSession(group: string, port: number, channel: number, secret: string, senderId: string, senderName: string, encryptionEnabled: boolean): Promise<boolean>;
  getTransportCapabilities?(): VoxRadioTransportCapabilities;
  startWebRtcSession?(group: string, port: number, channel: number, secret: string, senderId: string, senderName: string, encryptionEnabled: boolean, transportOptionsJson: string): Promise<boolean>;
  pressToTalk(): void;
  releaseToTalk(): void;
  sendText(text: string): void;
  sendLocation(latitude: number, longitude: number, accuracyM: number, altitudeM: number): void;
  stopSession(): void;
  getStatus(): { state: string; speakerId: string | null; speakerName: string | null };
}

const nativeModule = requireNativeModule<VoxRadioModule>("VoxRadio");

export default nativeModule;
export type { VoxRadioEvents, VoxRadioMessage, VoxRadioLocation, VoxRadioSessionConfig, VoxRadioStatus, VoxRadioTransportCapabilities };
