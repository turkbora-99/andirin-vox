import { NativeModule, registerWebModule } from "expo";

import type { VoxRadioEvents } from "./VoxRadio.types";

// Web/Expo Go preview never impersonates a radio network; the app surfaces this explicitly.
class VoxRadioWebModule extends NativeModule<VoxRadioEvents> {
  async startSession(_group: string, _port: number, _channel: number, _secret: string, _senderId: string, _senderName: string): Promise<boolean> {
    return false;
  }
  pressToTalk(): void {}
  releaseToTalk(): void {}
  sendText(_text: string): void {}
  sendLocation(_latitude: number, _longitude: number, _accuracyM: number, _altitudeM: number): void {}
  stopSession(): void {}
  getStatus() {
    return { state: "IDLE", speakerId: null, speakerName: null };
  }
}

export default registerWebModule(VoxRadioWebModule, "VoxRadio");
