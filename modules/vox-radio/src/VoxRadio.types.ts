export type VoxRadioStatus = {
  state: "IDLE" | "TRANSMITTING" | "RECEIVING" | "CHANNEL_BUSY" | "CONNECTING" | "ERROR" | "WARNING";
  detail: string;
  speakerId: string | null;
  speakerName: string | null;
  channel: number;
  connected: boolean;
};

export type VoxRadioMessage = {
  senderId: string;
  text: string;
  timestampMs: number;
  channel: number;
};

export type VoxRadioLocation = {
  latitude: number;
  longitude: number;
  accuracyM: number | null;
  altitudeM: number | null;
  senderId: string;
  timestampMs: number;
  channel: number;
};

export type VoxRadioEvents = {
  onStatus: (event: VoxRadioStatus) => void;
  onMessage: (event: VoxRadioMessage) => void;
  onLocation: (event: VoxRadioLocation) => void;
};

export type VoxRadioSessionConfig = {
  group: string;
  port: number;
  channel: number;
  secret: string;
  senderId: string;
  senderName: string;
};
