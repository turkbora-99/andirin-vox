export type WifiStatus = {
  wifiConnected: boolean;
  hotspotActive: boolean;
  localNetworkAvailable: boolean;
  networkType: "WIFI" | "MOBILE" | "VPN" | "ETHERNET" | "OTHER" | "NONE" | "UNKNOWN";
  internetValidated: boolean;
  metered: boolean;
  dataSaverEnabled: boolean;
  dataSaverWhitelisted: boolean;
  backgroundRestricted: boolean;
};
export type LocalWifiStatus = Pick<WifiStatus, "wifiConnected" | "hotspotActive" | "localNetworkAvailable">;
export type LocalHotspot = { active: boolean; ssid?: string | null; passphrase?: string | null; error?: string };
export type VoxRadioTransportCapabilities = { wanRelay: boolean; webRtc?: boolean };

export type WanConnectionPhase = "PREPARING" | "CONNECTING" | "JOINING" | "WAITING_FOR_PEER" | "VERIFYING_PEER" | "RETRYING" | "READY" | "ERROR";
export type WanNetworkBinding = "ACTIVE_NETWORK" | "ACTIVE_NETWORK_DIRECT" | "PROCESS_DEFAULT" | "UNKNOWN";

export type VoxRadioStatus = {
  state: "IDLE" | "TRANSMITTING" | "RECEIVING" | "CHANNEL_BUSY" | "CONNECTING" | "ERROR" | "WARNING";
  detail: string;
  speakerId: string | null;
  speakerName: string | null;
  channel: number;
  connected: boolean;
  phase?: WanConnectionPhase | null;
  networkDetail?: string | null;
  relayPeerCount?: number | null;
  verifiedPeerCount?: number | null;
  retryAttempt?: number | null;
  errorClass?: string | null;
  networkBinding?: WanNetworkBinding | null;
  httpStatus?: number | null;
  closeCode?: number | null;
  errorCode?: string | null;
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

export type LocationSharingStatus = {
  enabled: boolean;
  detail: string;
  error?: boolean;
};

export type VoxRadioEvents = {
  onStatus: (event: VoxRadioStatus) => void;
  onMessage: (event: VoxRadioMessage) => void;
  onLocation: (event: VoxRadioLocation) => void;
  onLiveLocation: (event: VoxRadioLocation) => void;
  onLocalLiveLocation: (event: VoxRadioLocation) => void;
  onLocationSharingStatus: (event: LocationSharingStatus) => void;
  onAudioLevel: (event: { dbfs: number; aec: boolean; ns: boolean; agc: boolean; codec: "PCM16" | "Opus"; bitrateKbps: number }) => void;
  onStations: (event: { stations: Array<{ senderId: string; lastSeenMs: number; rttMs: number | null }> }) => void;
  onHotspotStatus: (event: LocalHotspot) => void;
  onWifiStatus: (event: LocalWifiStatus) => void;
  onNetworkStatus: (event: WifiStatus) => void;
};

export type VoxRadioSessionConfig = {
  group: string;
  port: number;
  channel: number;
  secret: string;
  senderId: string;
  senderName: string;
  encryptionEnabled: boolean;
};
