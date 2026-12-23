import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { AudioSpectrum, CountdownRing, FieldTopBar, StateBadge } from "@/components/vox/field-chrome";
import { Panel, Screen, Toast } from "@/components/vox/ui";
import { Vox } from "@/constants/vox-theme";
import { useRadio } from "@/lib/radio-context";

const MAX_TALK_MS = 30_000;

export default function RadioScreen() {
  const router = useRouter();
  const {
    settings,
    connected,
    connectionMode,
    localReady,
    nativeAvailable,
    pttState,
    currentSpeaker,
    lastSpeaker,
    txStartedAt,
    stations,
    audioTelemetry,
    connect,
    disconnect,
    beginTalk,
    endTalk,
    toast,
    dismissToast,
  } = useRadio();
  const [holding, setHolding] = useState(false);
  const [talkLocked, setTalkLocked] = useState(false);
  const [localTxStartedAt, setLocalTxStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  const [failsafeNotice, setFailsafeNotice] = useState(false);
  const failsafeHandledAt = useRef<number | null>(null);

  const isTransmitting = pttState === "TRANSMITTING";
  const isReceiving = pttState === "RECEIVING";
  const isChannelBusy = pttState === "CHANNEL_BUSY";
  const isBusy = isReceiving || isChannelBusy;
  const serviceStarting = connected && connectionMode === "native" && !localReady;
  const timerStartedAt = localTxStartedAt ?? (isTransmitting ? txStartedAt : null);
  const elapsedMs = timerStartedAt == null ? 0 : Math.max(0, now - timerStartedAt);
  const remainingSeconds = Math.max(0, Math.ceil((MAX_TALK_MS - elapsedMs) / 1000));
  const timerProgress = timerStartedAt == null ? 1 : remainingSeconds / 30;

  const stateLabel = !connected
    ? "OTURUM KAPALI"
    : serviceStarting
      ? "SERVİS BAŞLIYOR"
    : isTransmitting
      ? "YAYINDA"
      : isReceiving
        ? "GELEN SES"
        : isChannelBusy
          ? "KANAL MEŞGUL"
          : "KANAL HAZIR";
  const stateTone = !connected
    ? "muted"
    : serviceStarting
      ? "busy"
    : isTransmitting
      ? "tx"
      : isReceiving
        ? "rx"
        : isChannelBusy
          ? "busy"
          : "ready";
  const accent = !connected
    ? Vox.muted
    : serviceStarting
      ? Vox.amber
    : isTransmitting
      ? Vox.coral
      : isReceiving
        ? Vox.green
        : isChannelBusy
          ? Vox.amber
          : Vox.lime;
  const pttDisabled = !connected || serviceStarting || isBusy || (talkLocked && isTransmitting);

  useEffect(() => {
    const clock = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(clock);
  }, []);

  useEffect(() => {
    if (timerStartedAt == null) return;
    const checkFailsafe = () => {
      if (Date.now() - timerStartedAt < MAX_TALK_MS || failsafeHandledAt.current === timerStartedAt) return;
      failsafeHandledAt.current = timerStartedAt;
      setHolding(false);
      setTalkLocked(false);
      setLocalTxStartedAt(null);
      setFailsafeNotice(true);
      endTalk();
    };
    checkFailsafe();
    const timer = setInterval(checkFailsafe, 200);
    return () => clearInterval(timer);
  }, [endTalk, timerStartedAt]);

  const pressIn = () => {
    if (pttDisabled) return;
    setFailsafeNotice(false);
    setHolding(true);
    if (localTxStartedAt == null) setLocalTxStartedAt(Date.now());
    if (!isTransmitting) beginTalk();
  };

  const pressOut = () => {
    setHolding(false);
    if (!talkLocked) {
      endTalk();
      setLocalTxStartedAt(null);
    }
  };

  const toggleTalkLock = () => {
    if (talkLocked) {
      setTalkLocked(false);
      setHolding(false);
      setLocalTxStartedAt(null);
      if (isTransmitting || holding) endTalk();
      return;
    }
    setTalkLocked(true);
  };

  const toggleConnection = () => {
    if (connected) {
      setHolding(false);
      setTalkLocked(false);
      setLocalTxStartedAt(null);
      void disconnect();
    } else {
      void connect();
    }
  };

  const levelText = audioTelemetry && Number.isFinite(audioTelemetry.dbfs)
    ? `${audioTelemetry.dbfs.toFixed(1)} dBFS`
    : "— dBFS";
  const mode = connectionMode;
  const infoItems = [
    connectionMode === "demo" || !nativeAvailable
      ? "Önizleme modunda gerçek ses veya UDP yayını yapılmaz. Yerel telsiz, desteklenen Android native derlemesi gerektirir."
      : "Yerel radyo bağlantısı desteklenen Android native derlemesinde çalışır.",
    "Ses yolu PCM16 kullanır (yaklaşık 256 kb/s); Opus bu uygulamada mevcut değildir.",
    "dBFS ve AEC / NS / AGC değerleri yalnızca native ses telemetrisi geldiğinde gösterilir; öncesinde — görünür.",
    `Şifreleme ayarı: ${settings.encryptionEnabled ? "açık" : "kapalı"}. Ayrıntılar için Ayarlar'ı kontrol edin.`,
    "PTT, yerel 30 saniyelik güvenlik süresi sonunda otomatik bırakılır.",
  ];

  return (
    <Screen>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <FieldTopBar
          callSign={settings.stationId}
          channel={settings.channel}
          connected={connectionMode === "native" ? connected && localReady : connected}
          mode={mode}
          state={pttState}
          infoTitle="Telsiz bilgisi"
          infoItems={infoItems}
        />

        {(connectionMode === "demo" || !nativeAvailable) && (
          <View style={styles.notice}>
            <Ionicons name="information-circle-outline" size={16} color={Vox.amber} />
            <Text style={styles.noticeText}>
              {connectionMode === "demo" ? "Önizleme · gerçek ses / ağ yayını yok" : "Native radyo modülü kullanılamıyor"}
            </Text>
          </View>
        )}

        <Panel style={[styles.radioPanel, { borderColor: `${accent}66` }]}>
          <View style={styles.stateHeader}>
            <View style={styles.stateCopy}>
              <Text style={[styles.stateEyebrow, { color: accent }]}>{settings.alias || "ANDIRIN VOX"}</Text>
              <Text style={styles.stateHeadline}>{stateLabel}</Text>
            </View>
            <StateBadge
              label={stateLabel}
              tone={stateTone}
              icon={isTransmitting ? "radio" : isReceiving ? "volume-high" : isChannelBusy ? "alert-circle" : serviceStarting ? "wifi-outline" : undefined}
            />
          </View>

          <View style={styles.pttZone}>
            <AudioSpectrum dbfs={audioTelemetry?.dbfs ?? null} active={isTransmitting || isReceiving} size={212} />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={serviceStarting ? "Yerel radyo servisi başlatılıyor" : talkLocked && isTransmitting ? "Konuşma kilitli; kilit düğmesiyle yayını bırakın" : "Basılı tutarak konuş"}
              accessibilityHint={serviceStarting ? "Yerel UDP bağlantısı hazır olunca PTT kullanılabilir." : "Basılı tuttuğunuz sürece yayın yapar. Konuşma kilidi açıksa yayın, bırakınca sürer; kilit düğmesiyle durdurun."}
              accessibilityState={{ disabled: pttDisabled, selected: isTransmitting }}
              disabled={pttDisabled}
              onPressIn={pressIn}
              onPressOut={pressOut}
              style={({ pressed }) => [
                styles.pttButton,
                { borderColor: accent, backgroundColor: isTransmitting ? Vox.coral : isReceiving ? "#123326" : isChannelBusy ? "#352817" : "#10252D" },
                pressed && !pttDisabled && styles.pttPressed,
                pttDisabled && styles.pttDisabled,
              ]}
            >
              <Ionicons
                name={isTransmitting ? "radio" : isReceiving ? "volume-high-outline" : isChannelBusy ? "pause-circle-outline" : serviceStarting ? "wifi-outline" : "mic-outline"}
                size={34}
                color={isTransmitting ? Vox.background : accent}
              />
              <Text style={[styles.pttTitle, { color: isTransmitting ? Vox.background : accent }]}>
                {isTransmitting ? (talkLocked ? "KİLİTLİ" : "YAYINDA") : isReceiving ? "DİNLENİYOR" : isChannelBusy ? "MEŞGUL" : serviceStarting ? "HAZIRLANIYOR" : connected ? "BASILI TUT" : "BAĞLAN"}
              </Text>
              <Text style={[styles.pttSub, isTransmitting && styles.pttSubActive]}>
                {isTransmitting ? (talkLocked ? "KİLİT DÜĞMESİYLE BIRAK" : "BIRAKINCA DURUR") : isBusy ? (currentSpeaker ? `${currentSpeaker} konuşuyor` : "KANAL KULLANILIYOR") : serviceStarting ? "AĞA KATILMASI BEKLENİYOR" : connected ? "BAS-KONUŞ" : "ÖNCE OTURUMU AÇ"}
              </Text>
            </Pressable>
          </View>

          <View style={styles.controlRow}>
            <View style={styles.holdHint}>
              <View style={[styles.liveDot, { backgroundColor: accent }]} />
              <Text style={styles.holdHintText}>{isTransmitting ? "GÖNDERİM AKTİF" : "BASILI TUTARAK KONUŞ"}</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={talkLocked ? "Konuşma kilidini kapat ve yayını bırak" : "Konuşma kilidini aç"}
              accessibilityHint={talkLocked ? "Yayın varsa durdurur; düğmeye yeniden basarak kilidi açabilirsiniz." : "Açıkken PTT'yi bırakmanız yayını durdurmaz. Düğmeye yeniden basarak kilidi kapatın."}
              accessibilityState={{ selected: talkLocked }}
              onPress={toggleTalkLock}
              style={[styles.lockButton, talkLocked && styles.lockButtonOn]}
            >
              <Ionicons name={talkLocked ? "lock-closed" : "lock-open-outline"} size={15} color={talkLocked ? Vox.coral : Vox.muted} />
              <Text style={[styles.lockText, talkLocked && { color: Vox.coral }]}>{talkLocked ? "KİLİT AÇIK · BIRAK" : "KİLİT KAPALI"}</Text>
            </Pressable>
          </View>

          <View style={styles.timerBlock}>
            <View style={styles.timerLabels}>
              <Text style={styles.timerHeading}>PTT SÜRE SINIRI</Text>
              <Text style={styles.timerSub}>{timerStartedAt == null ? "30 sn azami yayın" : `${remainingSeconds} sn kaldı`}</Text>
            </View>
            <CountdownRing
              progress={timerProgress}
              primary={String(remainingSeconds).padStart(2, "0")}
              secondary="SN"
              diameter={60}
            />
          </View>
          <View style={styles.progressTrack} accessibilityLabel={`${remainingSeconds} saniye kaldı`}>
            <View style={[styles.progressFill, { width: `${Math.max(0, Math.min(1, timerProgress)) * 100}%`, backgroundColor: remainingSeconds <= 5 ? Vox.coral : Vox.cyan }]} />
          </View>
          {failsafeNotice && <Text accessibilityLiveRegion="polite" style={styles.failsafeNotice}>30 sn sınırı doldu · PTT otomatik bırakıldı</Text>}
        </Panel>

        <Panel style={styles.lastSpeakerPanel}>
          <View style={styles.lastSpeakerIcon}><Ionicons name="ear-outline" size={17} color={Vox.cyan} /></View>
          <View style={styles.lastSpeakerCopy}>
            <Text style={styles.sectionEyebrow}>SON DUYULAN İSTASYON</Text>
            <Text style={styles.lastSpeakerName} numberOfLines={1}>{lastSpeaker || "Henüz konuşmacı yok"}</Text>
          </View>
          {isReceiving && <StateBadge label="CANLI" tone="rx" icon="volume-high" />}
        </Panel>

        <Panel style={styles.audioPanel}>
          <View style={styles.panelHeadingRow}>
            <View>
              <Text style={styles.sectionTitle}>Ses telemetrisi</Text>
              <Text style={styles.panelCaption}>Yalnızca native olay verisi</Text>
            </View>
            <Text style={styles.levelValue}>{levelText}</Text>
          </View>
          <View style={styles.audioStatusRow}>
            <AudioFlag label="AEC" value={audioTelemetry ? audioTelemetry.aec : null} />
            <AudioFlag label="NS" value={audioTelemetry ? audioTelemetry.ns : null} />
            <AudioFlag label="AGC" value={audioTelemetry ? audioTelemetry.agc : null} />
            <View style={styles.codecValue}>
              <Text style={styles.metricLabel}>CODEC</Text>
              <Text style={styles.metricValue}>{audioTelemetry ? `${audioTelemetry.codec} · ${audioTelemetry.bitrateKbps} kb/s` : "—"}</Text>
            </View>
          </View>
        </Panel>

        <Panel style={styles.stationsPanel}>
          <View style={styles.panelHeadingRow}>
            <View>
              <Text style={styles.sectionTitle}>İstasyonlar</Text>
              <Text style={styles.panelCaption}>{stations.length ? `${stations.length} eş istasyon bulundu` : serviceStarting ? "Radyo servisi başlatılıyor" : connected && connectionMode === "native" ? "Yerel oturum açık · eş aranıyor" : connected ? "Önizleme · LAN eşleri yok" : "Henüz eş istasyon yok"}</Text>
            </View>
            <Ionicons name="wifi-outline" size={18} color={connected ? Vox.green : Vox.dim} />
          </View>
          {stations.length === 0 ? (
            <View style={styles.emptyStations}>
              <Text style={styles.emptyText}>{serviceStarting ? "Yerel UDP soketi açılıyor; hazır durumunu bekleyin." : connected && connectionMode === "native" ? "5–10 sn içinde görünmezse Ayarlar'daki LAN tanısını izleyin." : connectionMode === "demo" ? "Önizleme gerçek Wi‑Fi keşfi yapmaz." : "Eş telemetrisi yerel oturum açılınca görünür."}</Text>
            </View>
          ) : stations.map((station) => (
            <View key={station.senderId} style={styles.stationRow}>
              <View style={styles.stationDot} />
              <Text style={styles.stationId} numberOfLines={1}>{station.senderId}</Text>
              <Text style={styles.stationMetric}>{station.rttMs == null || !Number.isFinite(station.rttMs) ? "—" : `${Math.round(station.rttMs)} ms`}</Text>
              <Text style={styles.stationSeen}>{formatLastSeen(station.lastSeenMs, now)}</Text>
            </View>
          ))}
        </Panel>

        <Panel style={styles.connectionPanel}>
          <View style={styles.connectionCopy}>
            <Text style={styles.sectionTitle}>{connected ? connectionMode === "native" ? serviceStarting ? "Servis başlatılıyor" : stations.length > 0 ? `${stations.length} eş bulundu` : "Yerel oturum açık · eş aranıyor" : "Demo açık · LAN yok" : "Oturum kapalı"}</Text>
            <Text style={styles.panelCaption}>{connected ? `${settings.group}:${settings.port} · ${connectionMode === "native" ? "yerel multicast" : "önizleme"}` : "Yerel kanala katılmak için oturum açın."}</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={connected ? "Radyo oturumunu kapat" : "Radyo oturumunu aç"} onPress={toggleConnection} style={[styles.connectionButton, connected && styles.disconnectButton]}>
            <Ionicons name={connected ? "power" : "flash-outline"} size={17} color={connected ? Vox.coral : Vox.background} />
            <Text style={[styles.connectionButtonText, connected && { color: Vox.coral }]}>{connected ? "KES" : nativeAvailable ? "AÇ" : "DEMO"}</Text>
          </Pressable>
        </Panel>

        <Pressable accessibilityRole="button" onPress={() => router.push("/(tabs)/settings")} style={styles.settingsLink}>
          <Ionicons name="options-outline" size={17} color={Vox.cyan} />
          <Text style={styles.settingsLinkText}>Ağ, istasyon ve güvenlik ayarları</Text>
          <Ionicons name="chevron-forward" size={16} color={Vox.muted} />
        </Pressable>
      </ScrollView>
      <Toast message={toast} onDismiss={dismissToast} />
    </Screen>
  );
}

function AudioFlag({ label, value }: { label: string; value: boolean | null }) {
  return (
    <View style={styles.audioFlag}>
      <Text style={styles.metricLabel}>{label}</Text>
      <Text style={[styles.metricValue, value === true && styles.metricOn, value === false && styles.metricOff]}>{value == null ? "—" : value ? "AÇIK" : "KAPALI"}</Text>
    </View>
  );
}

function formatLastSeen(timestamp: number, now: number) {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "—";
  const seconds = Math.floor(Math.max(0, now - timestamp) / 1_000);
  if (seconds < 2) return "şimdi";
  if (seconds < 60) return `${seconds} sn önce`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes} dk önce`;
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  scrollContent: { gap: 12, paddingBottom: 24 },
  notice: { minHeight: 34, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10, borderWidth: 1, borderColor: "#F4B85B44", backgroundColor: "#F4B85B0C", flexDirection: "row", alignItems: "center", gap: 7 },
  noticeText: { flex: 1, color: Vox.amber, fontSize: 10, fontWeight: "800" },
  radioPanel: { padding: 14, gap: 12, borderWidth: 1 },
  stateHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  stateCopy: { flex: 1, minWidth: 0 },
  stateEyebrow: { fontSize: 9, fontWeight: "900", letterSpacing: 1.1 },
  stateHeadline: { color: Vox.text, fontSize: 20, fontWeight: "900", letterSpacing: 0.1, marginTop: 3 },
  pttZone: { height: 216, alignItems: "center", justifyContent: "center", position: "relative" },
  pttButton: { width: 156, height: 156, borderRadius: 80, borderWidth: 2, alignItems: "center", justifyContent: "center", gap: 6, paddingHorizontal: 8, shadowColor: Vox.cyan, shadowOpacity: 0.18, shadowRadius: 18, elevation: 6 },
  pttPressed: { transform: [{ scale: 0.965 }] },
  pttDisabled: { opacity: 0.84 },
  pttTitle: { fontSize: 16, fontWeight: "900", letterSpacing: 0.6, textAlign: "center" },
  pttSub: { color: Vox.muted, fontSize: 8, fontWeight: "900", letterSpacing: 0.6, textAlign: "center" },
  pttSubActive: { color: "#142126" },
  controlRow: { minHeight: 38, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  holdHint: { flex: 1, flexDirection: "row", alignItems: "center", gap: 7 },
  liveDot: { width: 7, height: 7, borderRadius: 4 },
  holdHintText: { color: Vox.muted, fontSize: 8, fontWeight: "900", letterSpacing: 0.75 },
  lockButton: { minHeight: 38, borderRadius: 11, paddingHorizontal: 10, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderWidth: 1, borderColor: Vox.border, backgroundColor: Vox.raised },
  lockButtonOn: { borderColor: "#FF6B6388", backgroundColor: "#FF6B6314" },
  lockText: { color: Vox.muted, fontSize: 8, fontWeight: "900", letterSpacing: 0.45 },
  timerBlock: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, paddingHorizontal: 3, marginTop: 2 },
  timerLabels: { flex: 1, gap: 4 },
  timerHeading: { color: Vox.text, fontSize: 10, fontWeight: "900", letterSpacing: 0.9 },
  timerSub: { color: Vox.muted, fontSize: 11, fontWeight: "700" },
  progressTrack: { height: 5, overflow: "hidden", borderRadius: 99, backgroundColor: Vox.border, marginHorizontal: 3 },
  progressFill: { height: "100%", borderRadius: 99 },
  failsafeNotice: { color: Vox.coral, fontSize: 10, fontWeight: "800", textAlign: "center" },
  lastSpeakerPanel: { minHeight: 72, paddingHorizontal: 13, paddingVertical: 11, flexDirection: "row", alignItems: "center", gap: 10, borderColor: `${Vox.cyan}55`, backgroundColor: "#0C2029" },
  lastSpeakerIcon: { width: 38, height: 38, borderRadius: 12, borderWidth: 1, borderColor: `${Vox.cyan}44`, backgroundColor: `${Vox.cyan}10`, alignItems: "center", justifyContent: "center" },
  lastSpeakerCopy: { flex: 1, minWidth: 0, gap: 3 },
  sectionEyebrow: { color: Vox.cyan, fontSize: 8, fontWeight: "900", letterSpacing: 1 },
  lastSpeakerName: { color: Vox.text, fontSize: 14, fontWeight: "900" },
  audioPanel: { padding: 14, gap: 13 },
  panelHeadingRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  sectionTitle: { color: Vox.text, fontSize: 14, fontWeight: "900" },
  panelCaption: { color: Vox.muted, fontSize: 10, lineHeight: 14, marginTop: 3 },
  levelValue: { color: Vox.cyan, fontSize: 17, fontWeight: "900", fontVariant: ["tabular-nums"] },
  audioStatusRow: { flexDirection: "row", alignItems: "center", gap: 5 },
  audioFlag: { flex: 0.78, minHeight: 48, justifyContent: "center", paddingHorizontal: 8, borderRadius: 10, borderWidth: 1, borderColor: Vox.border, backgroundColor: Vox.raised, gap: 4 },
  codecValue: { flex: 1.6, minHeight: 48, justifyContent: "center", paddingHorizontal: 8, borderRadius: 10, borderWidth: 1, borderColor: Vox.border, backgroundColor: Vox.raised, gap: 4 },
  metricLabel: { color: Vox.dim, fontSize: 8, fontWeight: "900", letterSpacing: 0.75 },
  metricValue: { color: Vox.muted, fontSize: 10, fontWeight: "900" },
  metricOn: { color: Vox.green },
  metricOff: { color: Vox.muted },
  stationsPanel: { padding: 14, gap: 10 },
  emptyStations: { minHeight: 38, justifyContent: "center", borderTopWidth: 1, borderTopColor: Vox.border },
  emptyText: { color: Vox.dim, fontSize: 11 },
  stationRow: { minHeight: 38, flexDirection: "row", alignItems: "center", gap: 8, borderTopWidth: 1, borderTopColor: Vox.border },
  stationDot: { width: 7, height: 7, borderRadius: 5, backgroundColor: Vox.green },
  stationId: { color: Vox.text, fontSize: 11, fontWeight: "800", flex: 1 },
  stationMetric: { color: Vox.cyan, fontSize: 10, fontWeight: "900", minWidth: 42, textAlign: "right", fontVariant: ["tabular-nums"] },
  stationSeen: { color: Vox.muted, fontSize: 9, minWidth: 58, textAlign: "right" },
  connectionPanel: { flexDirection: "row", alignItems: "center", gap: 10, padding: 13 },
  connectionCopy: { flex: 1, minWidth: 0 },
  connectionButton: { minWidth: 78, minHeight: 44, borderRadius: 12, backgroundColor: Vox.cyan, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 6 },
  disconnectButton: { backgroundColor: "#FF6B6314", borderWidth: 1, borderColor: "#FF6B6366" },
  connectionButtonText: { color: Vox.background, fontSize: 10, fontWeight: "900", letterSpacing: 0.7 },
  settingsLink: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 4 },
  settingsLinkText: { color: Vox.cyan, fontSize: 12, fontWeight: "700", flex: 1 },
});
