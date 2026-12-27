import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import * as Location from "expo-location";
import * as SecureStore from "expo-secure-store";
import Constants from "expo-constants";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type PropsWithChildren } from "react";
import { AppState, Linking, PermissionsAndroid, Platform } from "react-native";
import { utf8ToBytes } from "@noble/hashes/utils";

import { getApiBaseUrl } from "@/constants/oauth";
import { getNativeRadio } from "@/lib/vox-radio";
import { buildWanDiagnostics } from "@/lib/wan-diagnostics";
import { hasVerifiedRadioPeer, shouldUpdateConnectionDetail } from "@/lib/wan-status";
import { retainActiveLiveLocations, retainFreshActiveLiveLocations, type LivePeerLocation } from "@/lib/live-location";
import { hasValidCommonKey, MIN_COMMON_KEY_BYTES } from "@/lib/radio-key";
import { hasAvailableWanRelayTransport, normalizePersistedNetworkMode, normalizeNetworkMode, requiresEncryption, requiresWanRelay, requiresWanRelayAvailability, type NetworkMode } from "@/lib/network-mode";
import { PttStateMachine, type PttState } from "@/src/ptt/state-machine";
import type { VoxRadioLocation, VoxRadioMessage, VoxRadioStatus, WifiStatus } from "@/modules/vox-radio/src/VoxRadio.types";

type ConnectionMode = "disconnected" | "native" | "demo";
type RadioSettings = { alias: string; stationId: string; group: string; port: number; channel: number; encryptionEnabled: boolean; networkMode: NetworkMode };
type SharedLocation = { latitude: number; longitude: number; accuracyM: number | null; altitudeM: number | null; timestampMs: number };
type ChatMessage = { id: string; senderId: string; senderName: string; text: string; timestampMs: number; local: boolean; location?: SharedLocation };
type StationTelemetry = { senderId: string; lastSeenMs: number; rttMs: number | null };
type AudioTelemetry = { dbfs: number; aec: boolean; ns: boolean; agc: boolean; codec: "PCM16" | "Opus"; bitrateKbps: number };

const PREFS_KEY = "andirinvox.preferences.v1";
const SECRET_KEY = "andirinvox.channel-secret.v1";
const LAST_SPEAKER_KEY = "andirinvox.last-speaker.v1";
const DEFAULT_GROUP = "239.255.42.1";
const DEFAULT_PORT = 42190;
const CHANNELS = [1, 2, 3, 4, 5, 6, 7, 8] as const;
const makeStationId = () => `AV-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
const DEFAULTS: RadioSettings = { alias: "Andırın İstasyonu", stationId: makeStationId(), group: DEFAULT_GROUP, port: DEFAULT_PORT, channel: 1, encryptionEnabled: true, networkMode: "WAN" };

function validPttState(value: string): value is PttState {
  return value === "IDLE" || value === "TRANSMITTING" || value === "RECEIVING" || value === "CHANNEL_BUSY";
}

function newMessageId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeLocation(event: VoxRadioLocation): SharedLocation {
  return { latitude: event.latitude, longitude: event.longitude, accuracyM: event.accuracyM, altitudeM: event.altitudeM, timestampMs: event.timestampMs };
}

export function formatCoordinates(latitude: number, longitude: number) {
  return `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
}

export function isValidMulticastAddress(value: string) {
  const parts = value.trim().split(".");
  if (parts.length !== 4) return false;
  const octets = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : NaN));
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  return octets[0] >= 224 && octets[0] <= 239;
}

type RadioContextValue = {
  settings: RadioSettings;
  setSettings: (value: RadioSettings) => void;
  channelSecret: string;
  setChannelSecret: (value: string) => void;
  saveSettings: (settings: RadioSettings, secret: string) => Promise<boolean>;
  connectionMode: ConnectionMode;
  connected: boolean;
  localReady: boolean;
  connectionDetail: string;
  connectionStatus: VoxRadioStatus | null;
  nativeAvailable: boolean;
  pttState: PttState;
  currentSpeaker: string | null;
  lastSpeaker: string | null;
  txStartedAt: number | null;
  unreadCount: number;
  stations: StationTelemetry[];
  wifiStatus: WifiStatus | null;
  liveLocations: Record<string, LivePeerLocation>;
  locationSharing: boolean;
  locationSharingPending: boolean;
  audioTelemetry: AudioTelemetry | null;
  messages: ChatMessage[];
  currentLocation: SharedLocation | null;
  toast: string | null;
  showToast: (message: string) => void;
  dismissToast: () => void;
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  beginTalk: () => void;
  endTalk: () => void;
  sendText: (text: string) => boolean;
  shareCurrentLocation: () => Promise<SharedLocation | null>;
  startLiveLocation: () => Promise<void>;
  stopLiveLocation: () => void;
  copyLocation: (location?: SharedLocation | null) => Promise<void>;
  copyConnectionDiagnostics: () => Promise<void>;
  openLocation: (location: SharedLocation) => Promise<void>;
  markMessagesRead: () => void;
};

const RadioContext = createContext<RadioContextValue | null>(null);

export function RadioProvider({ children }: PropsWithChildren) {
  const native = useMemo(() => getNativeRadio(), []);
  const nativeAvailable = native !== null;
  const [settings, setSettings] = useState(DEFAULTS);
  const [channelSecret, setChannelSecret] = useState("");
  const [connectionMode, setConnectionMode] = useState<ConnectionMode>("disconnected");
  const [connected, setConnected] = useState(false);
  const [localReady, setLocalReady] = useState(false);
  const [connectionDetail, setConnectionDetail] = useState("");
  const [connectionStatus, setConnectionStatus] = useState<VoxRadioStatus | null>(null);
  const [pttState, setPttState] = useState<PttState>("IDLE");
  const [currentSpeaker, setCurrentSpeaker] = useState<string | null>(null);
  const [lastSpeaker, setLastSpeaker] = useState<string | null>(null);
  const [txStartedAt, setTxStartedAt] = useState<number | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [stations, setStations] = useState<StationTelemetry[]>([]);
  const [wifiStatus, setWifiStatus] = useState<WifiStatus | null>(null);
  const [liveLocations, setLiveLocations] = useState<Record<string, LivePeerLocation>>({});
  const [locationSharing, setLocationSharing] = useState(false);
  const [locationSharingPending, setLocationSharingPending] = useState(false);
  const [audioTelemetry, setAudioTelemetry] = useState<AudioTelemetry | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [currentLocation, setCurrentLocation] = useState<SharedLocation | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastCallback = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasVerifiedPeerRef = useRef(false);
  const machine = useRef(new PttStateMachine(DEFAULTS.stationId));

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastCallback.current) clearTimeout(toastCallback.current);
    toastCallback.current = setTimeout(() => setToast(null), 3_200);
  }, []);
  const dismissToast = useCallback(() => setToast(null), []);

  useEffect(() => {
    let mounted = true;
    void (async () => {
      try {
        const raw = await AsyncStorage.getItem(PREFS_KEY);
        if (raw && mounted) {
          const saved = JSON.parse(raw) as Partial<RadioSettings>;
          const networkMode = normalizePersistedNetworkMode(saved.networkMode);
          setSettings({ ...DEFAULTS, ...saved, port: Number(saved.port ?? DEFAULT_PORT), channel: Number(saved.channel ?? 1), networkMode, encryptionEnabled: requiresEncryption(networkMode) || saved.encryptionEnabled === true });
        }
      } catch {
        if (mounted) showToast("Kaydedilmiş tercihler okunamadı; varsayılanlar kullanılıyor.");
      }
      try {
        const secret = await SecureStore.getItemAsync(SECRET_KEY);
        if (mounted && secret) setChannelSecret(secret);
      } catch {
        // SecureStore is unavailable in some preview runtimes; never fall back to plaintext storage.
      }
      try {
        const speaker = await AsyncStorage.getItem(LAST_SPEAKER_KEY);
        if (mounted && speaker) setLastSpeaker(speaker);
      } catch { /* Recent speaker is a convenience; radio operation does not depend on it. */ }
    })();
    return () => { mounted = false; if (toastCallback.current) clearTimeout(toastCallback.current); };
  }, [showToast]);

  useEffect(() => {
    const expiryTimer = setInterval(() => {
      const now = Date.now();
      setLiveLocations((current) => retainFreshActiveLiveLocations(current, Object.keys(current), now));
    }, 5_000);
    return () => clearInterval(expiryTimer);
  }, []);

  useEffect(() => {
    if (!native) return;
    const refreshNetworkStatus = () => {
      try { setWifiStatus(native.getNetworkStatus()); } catch { setWifiStatus(null); }
    };
    const initialWifiTimer = setTimeout(refreshNetworkStatus, 0);
    const networkPoll = setInterval(refreshNetworkStatus, 15_000);
    const appStateSub = AppState.addEventListener("change", (state) => {
      if (state === "active") refreshNetworkStatus();
    });
    const statusSub = native.addListener("onStatus", (event) => {
      setConnectionStatus(event);
      if (shouldUpdateConnectionDetail(event)) setConnectionDetail(event.detail);
      if (validPttState(event.state)) setPttState(event.state);
      setCurrentSpeaker(event.connected ? event.speakerName ?? event.speakerId ?? null : null);
      if (event.connected && event.speakerId) {
        const speaker = event.speakerName ?? event.speakerId;
        setLastSpeaker(speaker);
        void AsyncStorage.setItem(LAST_SPEAKER_KEY, speaker).catch(() => undefined);
      }
      if (event.state === "TRANSMITTING") setTxStartedAt((current) => current ?? Date.now());
      else if (validPttState(event.state)) setTxStartedAt(null);
      setConnected(event.connected);
      const peerReady = hasVerifiedRadioPeer(event);
      if (event.state === "CONNECTING" || event.state === "ERROR" || !event.connected || event.verifiedPeerCount != null) {
        setLocalReady(peerReady);
      }
      if (peerReady && !hasVerifiedPeerRef.current) showToast(`HMAC doğrulamalı eş bulundu (${event.verifiedPeerCount}); radyo hazır.`);
      hasVerifiedPeerRef.current = peerReady;
      if (event.state === "ERROR" || !event.connected) {
        setLocalReady(false);
        machine.current.endTransmit();
        setPttState("IDLE");
        setCurrentSpeaker(null);
        setTxStartedAt(null);
        if (!event.connected) {
          setConnectionDetail(event.detail || "Oturum kapalı");
          setStations([]);
          setLiveLocations({});
          setLocationSharing(false);
          setLocationSharingPending(false);
        }
        if (event.detail) showToast(event.detail);
      }
      if (event.state === "WARNING" && event.detail) showToast(event.detail);
      if (!event.connected) setConnectionMode("disconnected");
    });
    const messageSub = native.addListener("onMessage", (event) => {
      if (event.senderId === settings.stationId) return;
      setMessages((list) => [{ id: newMessageId(), senderId: event.senderId, senderName: event.senderId, text: event.text, timestampMs: event.timestampMs, local: false }, ...list].slice(0, 100));
      setUnreadCount((count) => count + 1);
    });
    const locationSub = native.addListener("onLocation", (event) => {
      if (event.senderId === settings.stationId) return;
      const location = normalizeLocation(event);
      setMessages((list) => [{ id: newMessageId(), senderId: event.senderId, senderName: event.senderId, text: "Konum paylaştı", timestampMs: event.timestampMs, local: false, location }, ...list].slice(0, 100));
      setUnreadCount((count) => count + 1);
    });
    const liveLocationSub = native.addListener("onLiveLocation", (event) => {
      if (event.senderId === settings.stationId) return;
      const location = normalizeLocation(event);
      setLiveLocations((current) => ({ ...current, [event.senderId]: { ...location, senderId: event.senderId, receivedAtMs: Date.now() } }));
    });
    const localLiveLocationSub = native.addListener("onLocalLiveLocation", (event) => {
      if (event.senderId !== settings.stationId) return;
      setCurrentLocation(normalizeLocation(event));
    });
    const locationSharingSub = native.addListener("onLocationSharingStatus", (event) => {
      setLocationSharingPending(false);
      setLocationSharing(event.enabled);
      if (event.error) showToast(event.detail || "Canlı konum paylaşımı başlatılamadı.");
    });
    const audioSub = native.addListener("onAudioLevel", (event) => setAudioTelemetry(event));
    const stationsSub = native.addListener("onStations", (event) => {
      setStations(event.stations);
      setLiveLocations((current) => retainActiveLiveLocations(current, event.stations.map((station) => station.senderId)));
    });
    const wifiSub = native.addListener("onNetworkStatus", (event) => setWifiStatus(event));
    return () => {
      clearTimeout(initialWifiTimer);
      clearInterval(networkPoll);
      appStateSub.remove();
      statusSub.remove(); messageSub.remove(); locationSub.remove(); liveLocationSub.remove();
      localLiveLocationSub.remove(); locationSharingSub.remove(); audioSub.remove(); stationsSub.remove(); wifiSub.remove();
    };
  }, [native, settings.stationId, showToast]);

  const saveSettings = useCallback(async (next: RadioSettings, secret: string) => {
    const alias = next.alias.trim();
    const stationId = next.stationId.trim();
    const networkMode = normalizeNetworkMode(next.networkMode);
    const normalized = { ...next, alias, stationId, group: next.group.trim(), networkMode, encryptionEnabled: requiresEncryption(networkMode) || next.encryptionEnabled === true };
    const stationIdBytes = utf8ToBytes(stationId).length;
    if (!alias || alias.length > 32) { showToast("İstasyon adı 1–32 karakter olmalı."); return false; }
    if (stationIdBytes < 1 || stationIdBytes > 32) { showToast("İstasyon kimliği UTF-8 olarak 1–32 bayt olmalı."); return false; }
    if (!isValidMulticastAddress(normalized.group)) { showToast("Multicast grubu 224.0.0.0–239.255.255.255 aralığında olmalı."); return false; }
    if (!Number.isInteger(normalized.port) || normalized.port < 1024 || normalized.port > 65535) { showToast("UDP portu 1024–65535 aralığında olmalı."); return false; }
    if (!CHANNELS.includes(normalized.channel as (typeof CHANNELS)[number])) { showToast("Kanal 1–8 aralığında olmalı."); return false; }
    const secretBytes = utf8ToBytes(secret.trim());
    if (secret.trim().length > 0 && secretBytes.length < MIN_COMMON_KEY_BYTES) { showToast(`HMAC anahtarı en az ${MIN_COMMON_KEY_BYTES} UTF-8 bayt olmalı.`); return false; }
    try {
      await AsyncStorage.setItem(PREFS_KEY, JSON.stringify(normalized));
      if (Platform.OS !== "web") {
        if (secret.trim()) await SecureStore.setItemAsync(SECRET_KEY, secret.trim());
        else await SecureStore.deleteItemAsync(SECRET_KEY);
      }
    } catch {
      showToast("Ayarlar güvenli biçimde kaydedilemedi. Kanal anahtarı diske yazılmadı.");
      return false;
    }
    setSettings(normalized);
    setChannelSecret(secret.trim());
    showToast(Platform.OS === "web" && secret.trim() ? "Ayarlar kaydedildi; önizlemede kanal anahtarı yalnızca bellekte tutulur." : "Ayarlar kaydedildi.");
    return true;
  }, [showToast]);

  const connect = useCallback(async () => {
    if (connected) return;
    if (requiresEncryption(settings.networkMode) && !settings.encryptionEnabled) {
      showToast("WAN ve HYBRID modlarında AES-GCM şifreleme zorunludur. Ayarlar'ı kaydedip yeniden deneyin.");
      return;
    }
    if (requiresWanRelayAvailability(settings.networkMode) && !hasAvailableWanRelayTransport(native)) {
      showToast("WAN başlatılamadı: bu native derlemede internet rölesi kullanılamıyor.");
      return;
    }
    const apiBaseUrl = requiresWanRelay(settings.networkMode) ? getApiBaseUrl().trim() : "";
    if (requiresWanRelayAvailability(settings.networkMode) && !apiBaseUrl) {
      showToast("WAN başlatılamadı: internet servis adresi yapılandırılmamış.");
      return;
    }
    if (!native) {
      setConnectionMode("demo");
      setConnected(true);
      setLocalReady(false);
      setConnectionDetail("Önizleme · gerçek ağ bağlantısı yok");
      setPttState("IDLE");
      showToast("Önizleme açık: bu ortam gerçek UDP veya ses yayınlamaz.");
      return;
    }
    if (!hasValidCommonKey(channelSecret)) {
      showToast("Ortak HMAC anahtarı eksik veya kısa. Ayarlar'da 32+ baytlık anahtarı kaydedin; iki telefonda da aynısı olmalı.");
      return;
    }
    if (Platform.OS !== "android") {
      showToast("Yerel PTT şu anda yalnızca Android özel derlemesinde kullanılabilir.");
      return;
    }
    try {
      const microphone = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
      if (microphone !== PermissionsAndroid.RESULTS.GRANTED) {
        showToast("Mikrofon izni verilmedi; saha oturumu başlatılmadı.");
        return;
      }
      if (Number(Platform.Version) >= 33) {
        const notification = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
        if (notification !== PermissionsAndroid.RESULTS.GRANTED) {
          showToast("Bildirim izni yok. Android, ön plan radyo servisini yine de kısıtlayabilir.");
        }
      }
      setConnectionMode("native");
      setConnected(true);
      setLocalReady(false);
      setConnectionStatus(null);
      hasVerifiedPeerRef.current = false;
      setConnectionDetail(settings.networkMode === "LAN" ? "Yerel taşıma başlatılıyor" : "WAN internet rölesine bağlanıyor");
      setPttState("IDLE");
      showToast(settings.networkMode === "LAN" ? "Yerel radyo servisi başlatılıyor…" : "İnternet rölesi başlatılıyor…");
      const sessionArguments = [settings.group, settings.port, settings.channel, channelSecret, settings.stationId, settings.alias, settings.encryptionEnabled] as const;
      const transportOptions = JSON.stringify({ networkMode: settings.networkMode, apiBaseUrl });
      const canAttemptWanRelay = requiresWanRelay(settings.networkMode) && hasAvailableWanRelayTransport(native) && typeof native.startWanSession === "function";
      const ok = canAttemptWanRelay
        ? await native.startWanSession!(...sessionArguments, transportOptions)
        : await native.startSession(...sessionArguments);
      if (!ok) throw new Error("Native radio session declined");
      if (settings.networkMode === "HYBRID" && !canAttemptWanRelay) showToast("Bu native sürümde WAN rölesi yok; yalnız LAN multicast ile devam ediliyor.");
    } catch (error) {
      setConnected(false);
      setLocalReady(false);
      setConnectionMode("disconnected");
      setConnectionDetail("Oturum kapalı");
      showToast(error instanceof Error ? `Radyo başlatılamadı: ${error.message}` : "Radyo başlatılamadı.");
    }
  }, [channelSecret, connected, native, settings, showToast]);

  const disconnect = useCallback(async () => {
    try { native?.stopSession(); } catch { /* native service may already be gone */ }
    machine.current.endTransmit();
    setConnected(false);
    setLocalReady(false);
    setConnectionMode("disconnected");
    setConnectionDetail("Oturum kapalı");
    setPttState("IDLE");
    setCurrentSpeaker(null);
    setTxStartedAt(null);
    setStations([]);
    setLiveLocations({});
    setLocationSharing(false);
    setLocationSharingPending(false);
    setAudioTelemetry(null);
    showToast("Radyo oturumu kapatıldı.");
  }, [native, showToast]);

  const beginTalk = useCallback(() => {
    if (!connected) { showToast("Önce radyo oturumuna bağlanın."); return; }
    if (connectionMode === "native" && !localReady) { showToast("Radyo internet rölesi/eş yolu henüz hazır değil."); return; }
    if (connectionMode === "native" && stations.length === 0) { showToast("Doğrulanmış aktif eş yok; karşı telefonun aynı oturuma katılmasını bekleyin."); return; }
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
    if (connectionMode === "native" && native) {
      try { native.pressToTalk(); } catch { showToast("PTT başlatılamadı; kanal durumunu kontrol edin."); }
      return;
    }
    if (!machine.current.beginTransmit()) { showToast("Kanal meşgul."); return; }
    setPttState("TRANSMITTING");
    setCurrentSpeaker(settings.alias);
  }, [connected, connectionMode, localReady, native, settings.alias, showToast, stations.length]);

  const endTalk = useCallback(() => {
    if (connectionMode === "native" && native) {
      try { native.releaseToTalk(); } catch { /* service may have stopped */ }
      return;
    }
    machine.current.endTransmit();
    setPttState("IDLE");
    setCurrentSpeaker(null);
  }, [connectionMode, native]);

  const sendText = useCallback((raw: string) => {
    const text = raw.trim();
    if (!text) return false;
    if (text.length > 180) { showToast("Mesaj en fazla 180 karakter olabilir."); return false; }
    if (utf8ToBytes(text).length > 512) { showToast("Mesajın UTF-8 boyutu 512 baytı aşıyor; metni kısaltın."); return false; }
    if (!connected) { showToast("Mesaj göndermek için radyo oturumuna bağlanın."); return false; }
    if (connectionMode === "native" && !localReady) { showToast("Radyo taşıması hazır olana kadar mesaj gönderilemez."); return false; }
    if (connectionMode === "native" && stations.length === 0) { showToast("Doğrulanmış aktif eş yok; mesaj gönderilmedi."); return false; }
    try {
      if (connectionMode === "native" && native && !native.sendText(text)) { showToast("Radyo taşıması hazır değil; mesaj gönderilmedi."); return false; }
      setMessages((list) => [{ id: newMessageId(), senderId: settings.stationId, senderName: settings.alias, text, timestampMs: Date.now(), local: true }, ...list].slice(0, 100));
      if (connectionMode === "demo") showToast("Demo mesajı yalnızca bu önizlemede tutuldu; ağa gönderilmedi.");
      return true;
    } catch {
      showToast("Mesaj gönderilemedi.");
      return false;
    }
  }, [connected, connectionMode, localReady, native, settings, showToast, stations.length]);

  const shareCurrentLocation = useCallback(async () => {
    if (!connected) { showToast("Konum paylaşmak için önce radyo oturumuna bağlanın."); return null; }
    if (connectionMode === "native" && !localReady) { showToast("Radyo taşıması hazır olana kadar konum gönderilemez."); return null; }
    if (connectionMode === "native" && stations.length === 0) { showToast("Doğrulanmış aktif eş yok; konum gönderilmedi."); return null; }
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== "granted") { showToast("Konum izni verilmedi; konum paylaşılmadı."); return null; }
      const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      const location: SharedLocation = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracyM: position.coords.accuracy,
        altitudeM: position.coords.altitude,
        timestampMs: position.timestamp,
      };
      if (connectionMode === "native" && native) {
        const sent = native.sendLocation(location.latitude, location.longitude, location.accuracyM ?? -1, location.altitudeM ?? Number.NaN);
        if (!sent) { showToast("Radyo taşıması hazır değil; konum gönderilmedi."); return null; }
      } else {
        setMessages((list) => [{ id: newMessageId(), senderId: settings.stationId, senderName: settings.alias, text: "Konum paylaştı", timestampMs: location.timestampMs, local: true, location }, ...list].slice(0, 100));
        showToast("Konum yalnızca bu önizlemeye eklendi; yerel ağa gönderilmedi.");
      }
      setCurrentLocation(location);
      return location;
    } catch (error) {
      showToast(error instanceof Error ? `Konum alınamadı: ${error.message}` : "Konum alınamadı.");
      return null;
    }
  }, [connected, connectionMode, localReady, native, settings, showToast, stations.length]);

  const startLiveLocation = useCallback(async () => {
    if (locationSharing || locationSharingPending) return;
    if (!connected || connectionMode !== "native" || !localReady || stations.length === 0) {
      showToast("Canlı konum için Android oturumunu açıp doğrulanmış aktif eşin bulunmasını bekleyin.");
      return;
    }
    if (Platform.OS !== "android" || !native) {
      showToast("Canlı konum yalnızca Android native derlemesinde kullanılabilir.");
      return;
    }
    try {
      let permission = await Location.getForegroundPermissionsAsync();
      if (permission.status !== "granted") permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== "granted") {
        showToast("Kullanım sırasında konum izni verilmedi; canlı konum başlatılmadı.");
        return;
      }
      setLocationSharingPending(true);
      native.startLiveLocation();
    } catch (error) {
      setLocationSharingPending(false);
      showToast(error instanceof Error ? `Canlı konum başlatılamadı: ${error.message}` : "Canlı konum başlatılamadı.");
    }
  }, [connected, connectionMode, localReady, locationSharing, locationSharingPending, native, showToast, stations.length]);

  const stopLiveLocation = useCallback(() => {
    if (!native || connectionMode !== "native") {
      setLocationSharing(false);
      setLocationSharingPending(false);
      return;
    }
    setLocationSharingPending(true);
    try { native.stopLiveLocation(); }
    catch (error) {
      setLocationSharingPending(false);
      showToast(error instanceof Error ? `Canlı konum durdurulamadı: ${error.message}` : "Canlı konum durdurulamadı.");
    }
  }, [connectionMode, native, showToast]);

  const copyLocation = useCallback(async (location = currentLocation) => {
    if (!location) { showToast("Kopyalanacak konum yok."); return; }
    await Clipboard.setStringAsync(formatCoordinates(location.latitude, location.longitude));
    showToast("Koordinatlar panoya kopyalandı.");
  }, [currentLocation, showToast]);

  const copyConnectionDiagnostics = useCallback(async () => {
    const diagnostics = buildWanDiagnostics({
      timestampUtc: new Date().toISOString(),
      appVersion: Constants.expoConfig?.version ?? "unknown",
      mode: settings.networkMode,
      networkType: wifiStatus?.networkType ?? "UNKNOWN",
      phase: connectionStatus?.phase ?? null,
      errorClass: connectionStatus?.errorClass ?? null,
      networkBinding: connectionStatus?.networkBinding ?? null,
      httpStatus: connectionStatus?.httpStatus ?? null,
      closeCode: connectionStatus?.closeCode ?? null,
      errorCode: connectionStatus?.errorCode ?? null,
      retryAttempt: connectionStatus?.retryAttempt ?? null,
      relayPeerCount: connectionStatus?.relayPeerCount ?? null,
      verifiedPeerCount: stations.length,
      apiBaseUrl: getApiBaseUrl(),
      group: settings.group,
      port: settings.port,
      channel: settings.channel,
    });
    try {
      await Clipboard.setStringAsync(JSON.stringify(diagnostics, null, 2));
      showToast("Güvenli tanılama kopyalandı; anahtar ve oda kimliği içermez.");
    } catch {
      showToast("Tanılama panoya kopyalanamadı.");
    }
  }, [connectionStatus, settings, showToast, stations.length, wifiStatus]);

  const openLocation = useCallback(async (location: SharedLocation) => {
    const label = encodeURIComponent(formatCoordinates(location.latitude, location.longitude));
    const url = Platform.OS === "android" ? `geo:${location.latitude},${location.longitude}?q=${location.latitude},${location.longitude}(${label})` : `https://www.openstreetmap.org/?mlat=${location.latitude}&mlon=${location.longitude}#map=16/${location.latitude}/${location.longitude}`;
    try { await Linking.openURL(url); } catch { showToast("Harita uygulaması açılamadı."); }
  }, [showToast]);

  const markMessagesRead = useCallback(() => setUnreadCount(0), []);

  const value = useMemo<RadioContextValue>(() => ({
    settings, setSettings, channelSecret, setChannelSecret, saveSettings,
    connectionMode, connected, localReady, connectionDetail, connectionStatus, nativeAvailable, pttState, currentSpeaker, lastSpeaker, txStartedAt, unreadCount, stations, wifiStatus, liveLocations, locationSharing, locationSharingPending, audioTelemetry, messages, currentLocation,
    toast, showToast, dismissToast, connect, disconnect, beginTalk, endTalk, sendText,
    shareCurrentLocation, startLiveLocation, stopLiveLocation, copyLocation, copyConnectionDiagnostics, openLocation, markMessagesRead,
  }), [settings, channelSecret, saveSettings, connectionMode, connected, localReady, connectionDetail, connectionStatus, nativeAvailable, pttState, currentSpeaker, lastSpeaker, txStartedAt, unreadCount, stations, wifiStatus, liveLocations, locationSharing, locationSharingPending, audioTelemetry, messages, currentLocation, toast, showToast, dismissToast, connect, disconnect, beginTalk, endTalk, sendText, shareCurrentLocation, startLiveLocation, stopLiveLocation, copyLocation, copyConnectionDiagnostics, openLocation, markMessagesRead]);

  return <RadioContext.Provider value={value}>{children}</RadioContext.Provider>;
}

export function useRadio() {
  const value = useContext(RadioContext);
  if (!value) throw new Error("useRadio must be used inside RadioProvider");
  return value;
}

export type { AudioTelemetry, ChatMessage, SharedLocation, RadioSettings, StationTelemetry };
