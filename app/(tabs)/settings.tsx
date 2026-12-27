import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import { useEffect, useMemo, useRef, useState } from "react";
import { KeyboardAvoidingView, Linking, PermissionsAndroid, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import QRCode from "react-native-qrcode-svg";

import { Eyebrow, Panel, PrimaryButton, Screen, ScreenTitle, Toast } from "@/components/vox/ui";
import { FieldTopBar, InfoModal } from "@/components/vox/field-chrome";
import { Vox } from "@/constants/vox-theme";
import { hasAvailableWanRelayTransport, NETWORK_MODES, parseSharedChannelConfig, requiresEncryption, requiresWanRelay, serializeSharedChannelConfig, type NetworkMode } from "@/lib/network-mode";
import { generateCommonKey, getCommonKeyByteLength, MIN_COMMON_KEY_BYTES } from "@/lib/radio-key";
import { isValidMulticastAddress, useRadio } from "@/lib/radio-context";
import { getNativeRadio } from "@/lib/vox-radio";
import type { LocalHotspot } from "@/modules/vox-radio/src/VoxRadio.types";

const MAX_QR_CHARS = 1800;

function Field({ label, value, onChangeText, placeholder, keyboardType, secureTextEntry, autoCapitalize = "none", editable = true, right }: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  keyboardType?: "default" | "numeric" | "decimal-pad";
  secureTextEntry?: boolean;
  autoCapitalize?: "none" | "sentences" | "words" | "characters";
  editable?: boolean;
  right?: React.ReactNode;
}) {
  return (
    <View style={styles.fieldWrap}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <View style={styles.inputShell}>
        <TextInput value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor={Vox.dim} keyboardType={keyboardType} secureTextEntry={secureTextEntry} autoCapitalize={autoCapitalize} autoCorrect={false} editable={editable} style={styles.input} />
        {right}
      </View>
    </View>
  );
}

export default function SettingsScreen() {
  const radio = useRadio();
  const { settings, channelSecret } = radio;
  const formKey = JSON.stringify([settings.alias, settings.stationId, settings.group, settings.port, settings.channel, settings.encryptionEnabled, settings.networkMode, channelSecret]);
  return <SettingsForm key={formKey} radio={radio} />;
}

function SettingsForm({ radio }: { radio: ReturnType<typeof useRadio> }) {
  const { settings, channelSecret, saveSettings, connected, localReady, connectionDetail, connectionStatus, copyConnectionDiagnostics, wifiStatus, nativeAvailable, connectionMode, connect, disconnect, toast, dismissToast, showToast, stations, pttState } = radio;
  const [alias, setAlias] = useState(settings.alias);
  const [stationId, setStationId] = useState(settings.stationId);
  const [group, setGroup] = useState(settings.group);
  const [port, setPort] = useState(String(settings.port));
  const [channel, setChannel] = useState(settings.channel);
  const [networkMode, setNetworkMode] = useState<NetworkMode>(settings.networkMode);
  const [secret, setSecret] = useState(channelSecret);
  const [encryptionEnabled, setEncryptionEnabled] = useState(settings.encryptionEnabled);
  const lanEncryptionPreference = useRef(settings.networkMode === "LAN" ? settings.encryptionEnabled : false);
  const [showSecret, setShowSecret] = useState(false);
  const [saving, setSaving] = useState(false);
  const [hotspotStarting, setHotspotStarting] = useState(false);
  const [showQR, setShowQR] = useState(false);
  const [importText, setImportText] = useState("");
  const [infoOpen, setInfoOpen] = useState(false);
  const [hotspot, setHotspot] = useState<LocalHotspot | null>(() => {
    try { return { active: getNativeRadio()?.getWifiStatus().hotspotActive ?? false }; }
    catch { return null; }
  });

  useEffect(() => {
    const native = getNativeRadio();
    if (!native) return;
    const subscription = native.addListener("onHotspotStatus", (event) => setHotspot(event));
    return () => subscription.remove();
  }, []);

  const wifiQr = useMemo(() => {
    if (!hotspot?.active || !hotspot.ssid) return "";
    const escape = (value: string) => value.replace(/[\\;,:\"]/g, (character) => `\\${character}`);
    return `WIFI:T:${hotspot.passphrase ? "WPA" : "nopass"};S:${escape(hotspot.ssid)};P:${escape(hotspot.passphrase ?? "")};;`;
  }, [hotspot]);

  const startAppHotspot = async () => {
    const native = getNativeRadio();
    if (Platform.OS !== "android" || !native) { showToast("Uygulama hotspot'u yalnızca Android özel derlemesinde kullanılabilir."); return; }
    if (hotspotStarting) return;
    setHotspotStarting(true);
    try {
      const permissionName = Number(Platform.Version) >= 33 ? "android.permission.NEARBY_WIFI_DEVICES" : PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION;
      const permission = await PermissionsAndroid.request(permissionName as never);
      if (permission !== PermissionsAndroid.RESULTS.GRANTED) {
        if (permission === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) {
          showToast("Wi-Fi izni kalıcı reddedildi. Uygulama bilgisi > İzinler bölümünden izin verin.");
          try { await Linking.openSettings(); } catch { /* Ayarlara elle gidilebilir. */ }
        } else {
          showToast("Wi-Fi izni verilmedi; Android yerel hotspot isteği başlatılmadı.");
        }
        return;
      }
      const result = await native.startLocalHotspot();
      setHotspot(result);
      showToast("Hotspot açıldı. İkinci telefonda QR'ı okutun, ağa katılmayı onaylayın ve internet yoksa ‘bağlı kal’ seçin.");
    } catch (error) {
      showToast(error instanceof Error ? `Hotspot açılamadı: ${error.message}` : "Android hotspot isteğini reddetti. Wi-Fi/tethering ayarlarını kontrol edin.");
    } finally {
      setHotspotStarting(false);
    }
  };

  const stopAppHotspot = () => {
    try { getNativeRadio()?.stopLocalHotspot(); setHotspot({ active: false }); showToast("Uygulama hotspot'u kapatıldı."); }
    catch { showToast("Hotspot kapatılamadı; Android Wi-Fi ayarlarını kontrol edin."); }
  };

  const locked = connected;
  const secretByteLength = getCommonKeyByteLength(secret);
  const secretIsSaved = secretByteLength > 0 && secret.trim() === channelSecret;
  const secretStatus = secretByteLength === 0
    ? "Eksik: bu anahtar olmadan oturum başlatılamaz."
    : secretByteLength < MIN_COMMON_KEY_BYTES
      ? `Yetersiz: ${secretByteLength}/${MIN_COMMON_KEY_BYTES} UTF-8 bayt.`
      : secretIsSaved
        ? `Hazır: ${secretByteLength} bayt bu telefona kaydedilmiş.`
        : `${secretByteLength} bayt yeterli; bu telefona kaydetmeniz gerekiyor.`;
  const groupValid = isValidMulticastAddress(group);
  const portNumber = Number(port);
  const wanRelayAvailable = hasAvailableWanRelayTransport(getNativeRadio());
  const shareCode = useMemo(() => serializeSharedChannelConfig({
    group,
    port: portNumber,
    channel,
    secret,
    encryptionEnabled,
    networkMode,
  }), [group, portNumber, channel, secret, encryptionEnabled, networkMode]);

  const handleNetworkModeChange = (nextMode: NetworkMode) => {
    if (networkMode === "LAN" && nextMode !== "LAN") lanEncryptionPreference.current = encryptionEnabled;
    setNetworkMode(nextMode);
    setEncryptionEnabled(requiresEncryption(nextMode) || (nextMode === "LAN" && lanEncryptionPreference.current));
  };

  const handleSave = async () => {
    if (connected) { showToast("Önce oturumu kapatın."); return; }
    setSaving(true);
    try {
      await saveSettings({ alias, stationId, group, port: portNumber, channel, encryptionEnabled, networkMode }, secret);
    } finally { setSaving(false); }
  };

  const handleCopy = async () => {
    try {
      await Clipboard.setStringAsync(shareCode);
      showToast("Yapılandırma kodu kopyalandı.");
    } catch { showToast("Kod panoya kopyalanamadı."); }
  };

  const handleGenerateCommonKey = async () => {
    if (connected) { showToast("Önce oturumu kapatın."); return; }
    try {
      setSecret(await generateCommonKey());
      setShowSecret(false);
      showToast("Güvenli 32 baytlık anahtar üretildi. Bu telefona kaydedin, sonra yapılandırmayı güvenli yoldan eşe aktarın.");
    } catch {
      showToast("Güvenli anahtar üretilemedi; cihaz kriptografik rastgele sayı sağlamadı.");
    }
  };

  const handleImport = () => {
    if (connected) { showToast("Önce oturumu kapatın."); return; }
    try {
      const value = parseSharedChannelConfig(importText);
      setGroup(value.group);
      setPort(String(value.port));
      setChannel(value.channel);
      setSecret(value.secret);
      setEncryptionEnabled(value.encryptionEnabled);
      setNetworkMode(value.networkMode);
      if (value.networkMode === "LAN") lanEncryptionPreference.current = value.encryptionEnabled;
      setImportText("");
      setShowQR(false);
      showToast("Kod yüklendi. Bağlantı başlamadı; kaydedin.");
    } catch (error) {
      showToast(error instanceof Error ? `İçe aktarma başarısız: ${error.message}` : "İçe aktarma başarısız; kodu kontrol edin.");
    }
  };

  const openNetworkSettings = async (target: "wifi" | "hotspot") => {
    if (Platform.OS !== "android") {
      showToast("Wi‑Fi ve erişim noktası kısayolları Android'de kullanılabilir.");
      return;
    }
    const action = target === "wifi" ? "android.settings.WIFI_SETTINGS" : "android.settings.TETHER_SETTINGS";
    try {
      await Linking.sendIntent(action);
    } catch {
      try {
        await Linking.sendIntent("android.settings.SETTINGS");
        showToast("Bu cihazda doğrudan ağ ekranı açılamadı; Ayarlar'dan Wi‑Fi veya Erişim Noktası'nı seçin.");
      } catch {
        showToast("Telefon ayarları açılamadı. Wi‑Fi veya Erişim Noktası'nı elle açın.");
      }
    }
  };

  const openAppSettings = async () => {
    try { await Linking.openSettings(); }
    catch { showToast("Uygulama ayarları açılamadı. Android Ayarlar > Uygulamalar > Andırın VOX bölümünü açın."); }
  };

  const networkTypeLabel = !wifiStatus ? "Bilinmiyor" : ({ WIFI: "Wi‑Fi", MOBILE: "Mobil veri", VPN: "VPN", ETHERNET: "Ethernet", OTHER: "Diğer ağ", NONE: "Ağ yok", UNKNOWN: "Bilinmiyor" } as const)[wifiStatus.networkType];
  const internetLabel = !wifiStatus ? "Durum alınamadı" : wifiStatus.internetValidated ? "İnternet erişimi doğrulandı" : "İnternet bağlantısı yok";
  const radioLinkLabel = connectionStatus?.state === "ERROR" ? connectionStatus.detail : !connected ? "Oturum kapalı" : connectionMode === "demo" ? "Önizleme · ağ bağlantısı yok" : stations.length > 0 ? settings.networkMode === "WAN" ? `İnternet üzerinden bağlı · ${stations.length} aktif eş` : `${stations.length} doğrulanmış aktif eş` : connectionStatus?.phase ? connectionDetail || connectionStatus.detail : connectionDetail || "Eş istasyonu bekleniyor";
  const peerDiagnosticLabel = connectionStatus?.state === "ERROR" ? connectionStatus.detail : !connected || connectionMode !== "native" ? nativeAvailable ? "Oturum kapalı" : "Özel Android build gerekli" : stations.length > 0 ? `${stations.length} doğrulanmış aktif eş` : connectionStatus?.phase ? connectionDetail || connectionStatus.detail : connectionDetail || (localReady ? "Doğrulanmış eş aranıyor" : "Bağlanıyor");
  const dataSaverLabel = !wifiStatus ? "Bilinmiyor" : !wifiStatus.dataSaverEnabled ? "Kapalı / uygulama kısıtlı değil" : wifiStatus.dataSaverWhitelisted ? "Açık · bu uygulama istisnalı" : "Açık · arka plan verisini kısıtlayabilir";

  return (
    <Screen>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
          <FieldTopBar callSign={stationId} channel={channel} connected={connectionMode === "native" ? connected && stations.length > 0 : connected} mode={connectionMode} state={pttState} infoTitle="Ağ bilgisi" infoItems={["WAN modunda eşler aynı Wi‑Fi ağına bağlı olmak zorunda değildir; WSS internet rölesi kullanılır.", "LAN ve hibrit modun yerel ayağı UDP multicast kullanır.", "Taşımanın açılması tek başına eş bulunduğu anlamına gelmez; yeşil bağlantı için doğrulanmış aktif istasyon gerekir."]} />
          <ScreenTitle title="Ayarlar" subtitle="İstasyon · internet · güvenlik" icon="options-outline" />

          <View style={styles.runtimeBanner}>
            <View style={[styles.runtimeDot, nativeAvailable && styles.runtimeDotOn]} />
            <View style={{ flex: 1 }}>
              <Text style={styles.runtimeTitle}>{nativeAvailable ? "Native radyo modülü mevcut" : "Önizleme ortamı"}</Text>
              <Text style={styles.runtimeSub}>{nativeAvailable ? "WAN rölesi ve LAN taşıması Android native build içinde bulunur." : "Web/Expo Go gerçek ağ veya arka plan PTT sunmaz."}</Text>
            </View>
            <Text style={styles.runtimeTag}>{connectionMode === "native" ? settings.networkMode : connectionMode === "demo" ? "DEMO" : "KAPALI"}</Text>
          </View>

          <Panel style={styles.panel}>
            <View style={styles.panelHeader}><View><Eyebrow>ANDROID AĞ DURUMU</Eyebrow><Text style={styles.panelTitle}>İnternet ve veri kısıtları</Text></View><Ionicons name="cellular-outline" size={22} color={Vox.cyan} /></View>
            <View style={styles.diagnosticBox}>
              <DiagnosticRow label="Ağ türü" value={networkTypeLabel} />
              <DiagnosticRow label="İnternet" value={internetLabel} />
              <DiagnosticRow label="Radyo yolu" value={radioLinkLabel} />
              {networkMode !== "LAN" ? <>
                <DiagnosticRow label="WAN aşaması" value={connectionStatus?.phase ?? "—"} />
                <DiagnosticRow label="WSS soket ağı" value={connectionStatus?.networkBinding === "ACTIVE_NETWORK_DIRECT" ? "Aktif Android ağı · doğrudan (proxy yok)" : connectionStatus?.networkBinding === "ACTIVE_NETWORK" ? "Android aktif ağına sabitli" : connectionStatus?.networkBinding === "PROCESS_DEFAULT" ? "Sistem varsayılan ağı" : "Bilinmiyor"} />
                <DiagnosticRow label="Relay / doğrulanmış eş" value={`${connectionStatus?.relayPeerCount ?? 0} / ${stations.length}`} />
                <DiagnosticRow label="HTTP / close / hata kodu" value={[connectionStatus?.httpStatus, connectionStatus?.closeCode, connectionStatus?.errorCode].filter((value) => value != null).join(" / ") || "—"} />
                <DiagnosticRow label="WSS hata sınıfı" value={connectionStatus?.errorClass ?? "—"} />
              </> : null}
              <DiagnosticRow label="Ölçümlü bağlantı" value={wifiStatus?.metered ? "Evet · mobil veri ücreti olabilir" : wifiStatus ? "Hayır / ölçümlü değil" : "Bilinmiyor"} />
              <DiagnosticRow label="Data Saver" value={dataSaverLabel} />
              <DiagnosticRow label="Arka plan" value={!wifiStatus ? "Bilinmiyor" : wifiStatus.backgroundRestricted ? "Kısıt bildirildi" : "Kısıt bildirilmiyor"} />
            </View>
            <Pressable accessibilityRole="button" onPress={() => void copyConnectionDiagnostics()} style={styles.networkAction}><Ionicons name="copy-outline" size={16} color={Vox.cyan} /><Text style={styles.networkActionText}>GÜVENLİ TANILAMA KOPYALA</Text></Pressable>
            <Text style={styles.helper}>Kopya yalnızca sürüm, UTC zaman, ağ türü, aşama/kodlar, eş sayıları, API ana adresi ve grup:port:kanal kapsamını içerir; anahtar, QR, oda kimliği/proof bilgisi veya mesaj içermez.</Text>
            {wifiStatus && (wifiStatus.dataSaverEnabled && !wifiStatus.dataSaverWhitelisted || wifiStatus.backgroundRestricted) ? <Text style={styles.validation}>Android veri tasarrufu veya arka plan kısıtı, ekran kapalıyken yeniden bağlanmayı/iletişimi geciktirebilir. Üreticiye özel pil yönetimi ayrıca etkili olabilir.</Text> : null}
            <Text style={styles.helper}>Ağ geçişinde WSS oturumu otomatik yeniden bağlanmayı dener. Durum bilgisi Android’in bildirdiği ağla sınırlıdır; operatör, OEM veya uygulama bazlı engellerin tümü tespit edilemeyebilir.</Text>
            <View style={styles.networkActionRow}>
              <Pressable accessibilityRole="button" onPress={openAppSettings} style={styles.networkAction}><Ionicons name="settings-outline" size={16} color={Vox.cyan} /><Text style={styles.networkActionText}>UYGULAMA AYARLARI</Text></Pressable>
              <Pressable accessibilityRole="button" onPress={() => void openNetworkSettings("wifi")} style={styles.networkAction}><Ionicons name="wifi-outline" size={16} color={Vox.cyan} /><Text style={styles.networkActionText}>AĞ AYARLARI</Text></Pressable>
            </View>
          </Panel>

          <Panel style={styles.panel}>
            <View style={styles.panelHeader}><View><Eyebrow>İSTASYON</Eyebrow><Text style={styles.panelTitle}>Çağrı kimliği</Text></View><Ionicons name="person-circle-outline" size={23} color={Vox.cyan} /></View>
            <Field label="İSTASYON ADI" value={alias} onChangeText={setAlias} placeholder="Andırın İstasyonu" editable={!locked} autoCapitalize="words" />
            <Field label="İSTASYON ID" value={stationId} onChangeText={setStationId} placeholder="AV-XXXXX" editable={!locked} autoCapitalize="characters" />
            <Text style={styles.helper}>Kimlik ağda görünür; kişisel bilgi kullanmayın.</Text>
          </Panel>

          <Panel style={styles.panel}>
            <View style={styles.panelHeader}><View><Eyebrow>AĞ</Eyebrow><Text style={styles.panelTitle}>Bağlantı modu</Text></View><Ionicons name="git-network-outline" size={22} color={Vox.cyan} /></View>
            <View accessibilityRole="radiogroup" accessibilityLabel="Ağ modu" style={styles.networkModeRow}>
              {NETWORK_MODES.map((mode) => <Pressable key={mode} accessibilityRole="radio" accessibilityState={{ selected: networkMode === mode, disabled: locked }} disabled={locked} onPress={() => handleNetworkModeChange(mode)} style={[styles.networkModeButton, networkMode === mode && styles.networkModeButtonSelected, locked && styles.disabled]}><Text style={[styles.networkModeText, networkMode === mode && styles.networkModeTextSelected]}>{mode}</Text></Pressable>)}
            </View>
            <Text style={styles.helper}>{networkMode === "LAN" ? "Yerel UDP multicast alternatifi; iki telefon aynı yerel ağa bağlı olmalıdır." : networkMode === "WAN" ? "Varsayılan mod · iki telefon farklı Wi‑Fi/mobil ağlarda olsa da internet üzerinden WSS rölesi kullanır." : "İnternet rölesi ve yerel multicast'i birlikte dener; kullanılabilir yol değişince diğerine geçer."}</Text>
            {networkMode === "LAN" ? <>
            <View style={styles.networkGuide}>
              <Text style={styles.networkGuideTitle}>Wi‑Fi veya telefon erişim noktası</Text>
              <Text style={styles.helper}>İki telefonu aynı yerel Wi‑Fi ağına bağlayın ya da bir telefonda erişim noktası açıp diğerini bağlayın. Uygulama UDP multicast kullanır; misafir ağı, istemci yalıtımı veya bazı hotspot cihazları eşler arası trafiği engelleyebilir.</Text>
              <View style={styles.networkActionRow}>
                <Pressable accessibilityRole="button" disabled={hotspotStarting || hotspot?.active} onPress={() => void startAppHotspot()} style={[styles.networkAction, (hotspotStarting || hotspot?.active) && styles.disabled]}>
                  <Ionicons name={hotspotStarting ? "hourglass-outline" : hotspot?.active ? "radio" : "radio-outline"} size={16} color={Vox.cyan} />
                  <Text style={styles.networkActionText}>{hotspotStarting ? "ANDROID BEKLENİYOR…" : hotspot?.active ? "UYGULAMA HOTSPOT'U AÇIK" : "HOTSPOT OLUŞTUR"}</Text>
                </Pressable>
                {hotspot?.active ? <Pressable accessibilityRole="button" onPress={stopAppHotspot} style={styles.networkAction}><Text style={styles.networkActionText}>DURDUR</Text></Pressable> : null}
              </View>
              {hotspot?.active ? (
                <View style={{ flexDirection: "row", gap: 14, alignItems: "center", padding: 12, marginTop: 10, borderRadius: 12, backgroundColor: "rgba(0,0,0,0.24)" }}>
                  {wifiQr ? <QRCode value={wifiQr} size={104} backgroundColor="#ffffff" color="#071018" /> : null}
                  <View style={{ flex: 1 }}>
                    <Text style={styles.networkGuideTitle}>Yerel ağ · internet yok</Text>
                    <Text style={styles.helper}>SSID: {hotspot.ssid || "Android yerel erişim noktası"}</Text>
                    <Text style={styles.helper}>Parola: {hotspot.passphrase || "Bu ağ parola istemiyor"}</Text>
                    <Text style={styles.helper}>Diğer telefonda QR’ı tarayın veya Wi‑Fi ayarlarından SSID’ye katılın; uygulama karşı telefonu otomatik bağlayamaz.</Text>
                  </View>
                </View>
              ) : null}
              {hotspot?.error ? <Text style={styles.validation}>{hotspot.error}</Text> : null}
              {hotspot?.active ? <Text style={styles.helper}>İkinci telefonda QR sonrası Android’in “İnternet yok” uyarısı çıkarsa bu ağa bağlı kalmayı onaylayın. İki cihazda da Andırın VOX’u açık tutup aynı kanal/anahtar ayarlarını kullanın.</Text> : null}
              <View style={styles.networkActionRow}>
                <Pressable accessibilityRole="button" accessibilityLabel="Telefonun Wi-Fi ayarlarını aç" onPress={() => void openNetworkSettings("wifi")} style={styles.networkAction}>
                  <Ionicons name="wifi-outline" size={16} color={Vox.cyan} />
                  <Text style={styles.networkActionText}>WI‑FI AYARLARI</Text>
                </Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel="Telefonun hotspot ve erişim noktası ayarlarını aç" onPress={() => void openNetworkSettings("hotspot")} style={styles.networkAction}>
                  <Ionicons name="radio-outline" size={16} color={Vox.cyan} />
                  <Text style={styles.networkActionText}>HOTSPOT AYARLARI</Text>
                </Pressable>
              </View>
            </View>
            <Field label="MULTICAST GRUBU" value={group} onChangeText={setGroup} placeholder="239.255.42.1" editable={!locked} />
            {!groupValid ? <Text style={styles.validation}>224.0.0.0–239.255.255.255 aralığı gerekli.</Text> : null}
            <Field label="UDP PORTU" value={port} onChangeText={(value) => setPort(value.replace(/[^0-9]/g, "").slice(0, 5))} placeholder="42190" keyboardType="numeric" editable={!locked} />
            </> : <View style={[styles.networkGuide, styles.transportUnavailable]}>
              <Ionicons name="information-circle-outline" size={17} color={Vox.amber} />
              <Text style={styles.transportUnavailableTitle}>{wanRelayAvailable ? "WSS internet rölesi native tarafta mevcut" : "WSS internet rölesi kullanılamıyor"}</Text>
              <Text style={styles.helper}>{wanRelayAvailable ? "Bu yalnızca uygulamadaki taşıma kodunun varlığını gösterir. Gerçek bağlantı için API adresi, güncel binary relay backend'i ve eş istasyonu gerekir; cihaz/operatör uyumluluğunu garanti etmez." : "Bu uygulama derlemesinde WSS röle API'si yok. WAN hazır gösterilmez; güncel native build gerekir."}</Text>
            </View>}
            <View style={styles.fieldWrap}>
              <Text style={styles.fieldLabel}>KANAL</Text>
              <View style={styles.channels}>{[1, 2, 3, 4, 5, 6, 7, 8].map((item) => <Pressable key={item} disabled={locked} onPress={() => setChannel(item)} style={[styles.channelChip, channel === item && styles.channelChipSelected, locked && styles.disabled]}><Text style={[styles.channelChipText, channel === item && styles.channelChipTextSelected]}>{String(item).padStart(2, "0")}</Text></Pressable>)}</View>
            </View>
            <View style={styles.diagnosticBox}>
              {networkMode !== "WAN" ? <>
                <DiagnosticRow label="Multicast" value="Otomatik doğrulanamıyor" />
                <DiagnosticRow label="AP isolation" value="Otomatik doğrulanamıyor" />
              </> : null}
              <DiagnosticRow label={networkMode === "LAN" ? "LAN eşleri" : networkMode === "HYBRID" ? "Hibrit eş yolu" : "WAN eşleri"} value={peerDiagnosticLabel} />
              <Text style={styles.helper}>{networkMode === "LAN" ? "LAN eşleşmesi için iki telefondaki multicast grubu, port, kanal ve HMAC anahtarı aynı olmalı. Multicast/AP yalıtımı cihazdan otomatik doğrulanamaz." : networkMode === "WAN" ? "WAN eşleri aynı Wi‑Fi ağında olmak zorunda değildir. İki telefon aynı kanal/anahtarla güncel WSS röle backend'ine bağlanmalıdır." : "Hibrit mod yerel multicast ve WSS internet rölesini dener; gerçek eş/taşıma durumu cihazda doğrulanmalıdır."}</Text>
            </View>
          </Panel>

          <Panel style={styles.panel}>
            <View style={styles.panelHeader}><View><Eyebrow>GÜVENLİK</Eyebrow><Text style={styles.panelTitle}>Kanal anahtarı</Text></View><Ionicons name="shield-checkmark-outline" size={22} color={Vox.lime} /></View>
            <Field label="ORTAK HMAC ANAHTARI · EN AZ 32 BAYT" value={secret} onChangeText={setSecret} placeholder="İki telefonda harf harfine aynı olmalı" secureTextEntry={!showSecret} editable={!locked} right={<Pressable accessibilityRole="button" accessibilityLabel={showSecret ? "Anahtarı gizle" : "Anahtarı göster"} onPress={() => setShowSecret((shown) => !shown)} style={styles.eyeButton}><Ionicons name={showSecret ? "eye-off-outline" : "eye-outline"} size={18} color={Vox.muted} /></Pressable>} />
            <Text style={[styles.keyStatus, secretByteLength >= MIN_COMMON_KEY_BYTES && (secretIsSaved ? styles.keyStatusReady : styles.keyStatusWarning)]}>{secretStatus}</Text>
            <CompactButton label="Güvenli 32 baytlık anahtar üret" icon="key-outline" onPress={handleGenerateCommonKey} disabled={locked} />
            <Text style={styles.helper}>Üretilen 64 hex karakter, 32 rastgele baytın metin gösterimidir (256 bit). İki telefona da aynı metni aktarın.</Text>
            <View style={styles.switchRow}>
              <View style={{ flex: 1 }}><Text style={styles.switchTitle}>AES-GCM şifreleme</Text><Text style={styles.switchSub}>{requiresEncryption(networkMode) ? "WAN/HYBRID için zorunlu" : encryptionEnabled ? "Açık · tüm eşlerde gerekli" : "Kapalı · isteğe bağlı"}</Text></View>
              <Switch value={encryptionEnabled} onValueChange={(enabled) => { setEncryptionEnabled(enabled); if (networkMode === "LAN") lanEncryptionPreference.current = enabled; }} disabled={locked || requiresEncryption(networkMode)} trackColor={{ false: Vox.border, true: `${Vox.cyan}88` }} thumbColor={encryptionEnabled ? Vox.cyan : Vox.muted} />
              <Pressable accessibilityRole="button" accessibilityLabel="Şifreleme hakkında bilgi" onPress={() => setInfoOpen(true)} style={styles.infoButton}><Ionicons name="information-circle-outline" size={20} color={Vox.muted} /></Pressable>
            </View>
            <Text style={styles.helper}>{requiresEncryption(networkMode) ? "WAN/HYBRID bağlantısı AES-GCM kapalıyken kaydedilemez veya başlatılamaz." : "32 ASCII karakter en az 32 bayttır. HMAC paket kaynağını/bütünlüğünü doğrular; içeriği şifrelemez. Gizlilik için tüm eşlerde AES-GCM yöntemini açın."}</Text>
            <Text style={styles.helper}>Anahtar bu Android telefonda güvenli depoda saklanır; diğer telefona ayrıca aktarılıp orada kaydedilmelidir.</Text>
          </Panel>

          <Panel style={styles.panel}>
            <View style={styles.panelHeader}><View><Eyebrow>PAYLAŞIM</Eyebrow><Text style={styles.panelTitle}>Kanal yapılandırması</Text></View><Ionicons name="qr-code-outline" size={22} color={Vox.cyan} /></View>
            <Text style={styles.helper}>Bir telefonda ayarları kaydedin, kodu özel/güvenli yoldan paylaşın; diğer telefonda yapıştırıp yükleyin ve orada da kaydedin. Kod ağ modunu, grup, port, kanal, gizli anahtar ve şifreleme kipini içerir (v2; v1 kodları LAN olarak içe aktarılır).</Text>
            <View style={styles.actionRow}>
              <CompactButton label="QR göster" icon="qr-code-outline" onPress={() => setShowQR((shown) => !shown)} />
              <CompactButton label="Kodu kopyala" icon="copy-outline" onPress={() => void handleCopy()} />
            </View>
            {showQR ? <View style={styles.qrWrap}>{shareCode.length <= MAX_QR_CHARS ? <QRCode value={shareCode} size={190} backgroundColor="#FFFFFF" color="#111111" /> : <Text style={styles.validation}>Kod QR için çok uzun; kopyalamayı kullanın.</Text>}</View> : null}
            <View style={styles.warningBox}><Ionicons name="warning-outline" size={15} color={Vox.amber} /><Text style={styles.warningText}>QR/kod anahtarı açıkça içerir. Gören veya tarayan herkes okuyabilir.</Text></View>
            <Text style={styles.fieldLabel}>KODU YAPIŞTIRARAK İÇE AKTAR</Text>
            <TextInput value={importText} onChangeText={setImportText} editable={!locked} multiline placeholder="JSON kodunu buraya yapıştırın" placeholderTextColor={Vox.dim} autoCapitalize="none" autoCorrect={false} style={[styles.importInput, locked && styles.disabled]} />
            <CompactButton label="Doğrula ve yükle" icon="download-outline" onPress={handleImport} disabled={locked || !importText.trim()} />
            <Text style={styles.helper}>İçe aktarma yalnızca formu doldurur; ikinci telefonda ayrıca kaydedin. WAN’da aynı Wi‑Fi gerekmez; iki telefonda kanal, anahtar ve AES-GCM kipi aynı olmalıdır. LAN için aynı yerel ağ şarttır.</Text>
          </Panel>

          <PrimaryButton title={saving ? "KAYDEDİLİYOR…" : "AYARLARI GÜVENLİ KAYDET"} onPress={() => void handleSave()} icon="save-outline" loading={saving} disabled={locked} />
          <Pressable accessibilityRole="button" onPress={() => void (connected ? disconnect() : connect())} style={[styles.sessionButton, connected && styles.sessionButtonOn]}>
            <Ionicons name={connected ? "power" : "radio-outline"} size={17} color={connected ? Vox.coral : Vox.cyan} />
            <Text style={[styles.sessionButtonText, connected && { color: Vox.coral }]}>{connected ? "OTURUMU KAPAT" : requiresWanRelay(networkMode) && !wanRelayAvailable && networkMode === "WAN" ? "WAN RÖLESİ GEREKLİ" : nativeAvailable ? "RADYO OTURUMUNU BAŞLAT" : networkMode === "LAN" ? "ÖNİZLEMEYİ BAŞLAT" : "WAN OTURUMU BAŞLAT"}</Text>
          </Pressable>
          <Text style={styles.buildFoot}>Andırın VOX · prototip. Saha doğrulaması olmadan kritik iletişimde kullanmayın.</Text>
        </ScrollView>
      </KeyboardAvoidingView>
      <InfoModal visible={infoOpen} title="AES-GCM şifreleme" items={[requiresEncryption(networkMode) ? "WAN/HYBRID için AES-GCM zorunludur ve kapatılamaz." : "LAN modunda AES-GCM isteğe bağlıdır; bütün eşler aynı anda etkinleştirmelidir.", "Şifreleme kipleri uyuşmazsa istasyonlar haberleşemez.", "Kimliği doğrulanmış AES-GCM ve HMAC kullanılır.", "QR/kod içindeki anahtarı gören veya tarayan herkes okuyabilir."]} onClose={() => setInfoOpen(false)} />
      <Toast message={toast} onDismiss={dismissToast} />
    </Screen>
  );
}

function DiagnosticRow({ label, value }: { label: string; value: string }) {
  return <View style={styles.diagnosticRow}><Text style={styles.diagnosticLabel}>{label}</Text><Text style={styles.diagnosticValue}>{value}</Text></View>;
}

function CompactButton({ label, icon, onPress, disabled = false }: { label: string; icon: keyof typeof Ionicons.glyphMap; onPress: () => void; disabled?: boolean }) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={[styles.compactButton, disabled && styles.disabled]}><Ionicons name={icon} size={15} color={Vox.cyan} /><Text style={styles.compactButtonText}>{label}</Text></Pressable>;
}

const styles = StyleSheet.create({
  scrollContent: { gap: 12, paddingBottom: 24 },
  runtimeBanner: { minHeight: 58, padding: 11, flexDirection: "row", alignItems: "center", gap: 9, borderRadius: 14, borderWidth: 1, borderColor: Vox.border, backgroundColor: Vox.surface },
  runtimeDot: { width: 8, height: 8, borderRadius: 5, backgroundColor: Vox.amber },
  runtimeDotOn: { backgroundColor: Vox.green },
  runtimeTitle: { color: Vox.text, fontSize: 12, fontWeight: "800" },
  runtimeSub: { color: Vox.muted, fontSize: 10, lineHeight: 14, marginTop: 2 },
  runtimeTag: { color: Vox.cyan, fontSize: 8, fontWeight: "900", letterSpacing: 0.8 },
  panel: { gap: 11 },
  networkModeRow: { flexDirection: "row", gap: 7 },
  networkModeButton: { flex: 1, minHeight: 40, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: Vox.border, borderRadius: 10, backgroundColor: Vox.background },
  networkModeButtonSelected: { borderColor: Vox.cyan, backgroundColor: `${Vox.cyan}18` },
  networkModeText: { color: Vox.muted, fontSize: 10, fontWeight: "900", letterSpacing: 0.5 },
  networkModeTextSelected: { color: Vox.cyan },
  networkGuide: { gap: 8, padding: 10, borderRadius: 12, borderWidth: 1, borderColor: `${Vox.cyan}44`, backgroundColor: `${Vox.cyan}08` },
  transportUnavailable: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", borderColor: `${Vox.amber}55`, backgroundColor: `${Vox.amber}08` },
  transportUnavailableTitle: { color: Vox.amber, fontSize: 11, fontWeight: "900" },
  networkGuideTitle: { color: Vox.text, fontSize: 12, fontWeight: "800" },
  networkActionRow: { flexDirection: "row", gap: 8 },
  networkAction: { flex: 1, minHeight: 42, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingHorizontal: 7, borderRadius: 10, borderWidth: 1, borderColor: Vox.border, backgroundColor: Vox.background },
  networkActionText: { color: Vox.cyan, fontSize: 8, fontWeight: "900", letterSpacing: 0.35 },
  panelHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 1 },
  panelTitle: { color: Vox.text, fontSize: 15, fontWeight: "800", marginTop: 4 },
  fieldWrap: { gap: 5 },
  fieldLabel: { color: Vox.muted, fontSize: 9, fontWeight: "900", letterSpacing: 0.8 },
  inputShell: { minHeight: 44, flexDirection: "row", alignItems: "center", borderRadius: 11, borderWidth: 1, borderColor: Vox.border, backgroundColor: Vox.background },
  input: { flex: 1, minHeight: 42, color: Vox.text, paddingHorizontal: 11, fontSize: 13, fontVariant: ["tabular-nums"] },
  eyeButton: { minWidth: 40, height: 42, alignItems: "center", justifyContent: "center" },
  helper: { color: Vox.dim, fontSize: 9, lineHeight: 13 },
  keyStatus: { color: Vox.coral, fontSize: 10, lineHeight: 14, fontWeight: "800" },
  keyStatusReady: { color: Vox.green },
  keyStatusWarning: { color: Vox.amber },
  validation: { color: Vox.coral, fontSize: 10, fontWeight: "700" },
  channels: { flexDirection: "row", gap: 6, flexWrap: "wrap" },
  channelChip: { width: 38, height: 36, borderRadius: 10, borderColor: Vox.border, borderWidth: 1, backgroundColor: Vox.background, alignItems: "center", justifyContent: "center" },
  channelChipSelected: { borderColor: Vox.cyan, backgroundColor: `${Vox.cyan}18` },
  channelChipText: { color: Vox.muted, fontSize: 10, fontWeight: "800" },
  channelChipTextSelected: { color: Vox.cyan },
  disabled: { opacity: 0.5 },
  diagnosticBox: { gap: 6, padding: 9, borderRadius: 11, borderWidth: 1, borderColor: Vox.border, backgroundColor: Vox.background },
  diagnosticRow: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
  diagnosticLabel: { color: Vox.muted, fontSize: 10, fontWeight: "700" },
  diagnosticValue: { color: Vox.amber, fontSize: 10, fontWeight: "800" },
  switchRow: { minHeight: 48, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, borderWidth: 1, borderColor: Vox.border, borderRadius: 12, backgroundColor: Vox.background },
  switchTitle: { color: Vox.text, fontSize: 12, fontWeight: "800" },
  switchSub: { color: Vox.muted, fontSize: 9, marginTop: 2 },
  infoButton: { width: 28, height: 36, alignItems: "center", justifyContent: "center" },
  actionRow: { flexDirection: "row", gap: 8 },
  compactButton: { minHeight: 40, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7, paddingHorizontal: 12, borderWidth: 1, borderColor: Vox.border, borderRadius: 11, backgroundColor: Vox.background },
  compactButtonText: { color: Vox.cyan, fontSize: 10, fontWeight: "800" },
  qrWrap: { padding: 14, alignItems: "center", backgroundColor: "#FFFFFF", borderRadius: 13 },
  warningBox: { flexDirection: "row", alignItems: "flex-start", gap: 7, padding: 9, borderRadius: 10, backgroundColor: "#F4B85B0D", borderColor: "#F4B85B44", borderWidth: 1 },
  warningText: { flex: 1, color: Vox.amber, fontSize: 10, lineHeight: 14, fontWeight: "600" },
  importInput: { minHeight: 84, maxHeight: 150, borderWidth: 1, borderColor: Vox.border, borderRadius: 11, backgroundColor: Vox.background, color: Vox.text, padding: 10, fontSize: 11, textAlignVertical: "top" },
  sessionButton: { minHeight: 46, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderRadius: 13, borderWidth: 1, borderColor: Vox.border, backgroundColor: Vox.surface },
  sessionButtonOn: { borderColor: "#FF6B6355", backgroundColor: "#FF6B630D" },
  sessionButtonText: { color: Vox.cyan, fontSize: 10, fontWeight: "900", letterSpacing: 0.5 },
  buildFoot: { textAlign: "center", color: Vox.dim, fontSize: 9, lineHeight: 13, paddingHorizontal: 10 },
});
