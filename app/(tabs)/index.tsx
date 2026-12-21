import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { SignalMark, Eyebrow, Panel, Screen, ScreenTitle, StatusPill, Toast } from "@/components/vox/ui";
import { Vox } from "@/constants/vox-theme";
import { useRadio } from "@/lib/radio-context";

export default function RadioScreen() {
  const router = useRouter();
  const { connected, connectionMode, nativeAvailable, settings, pttState, currentSpeaker, connect, disconnect, beginTalk, endTalk, toast, dismissToast } = useRadio();
  const [holding, setHolding] = useState(false);
  const isBusy = pttState === "RECEIVING" || pttState === "CHANNEL_BUSY";
  const isTalking = holding || pttState === "TRANSMITTING";
  const statusLabel = connectionMode === "demo" ? "ÖNİZLEME / YAYIN YOK" : connectionMode === "native" ? "YEREL UDP / ANDROID" : nativeAvailable ? "NATIVE MODÜL HAZIR" : "WEB / EXPO GO DEMO";

  const pressIn = () => {
    setHolding(true);
    beginTalk();
  };
  const pressOut = () => {
    setHolding(false);
    endTalk();
  };

  return (
    <Screen>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>
        <ScreenTitle title="Telsiz" subtitle="Yerel ağ · bas-konuş · düşük gecikme hedefi" />

        <Panel style={styles.sessionPanel}>
          <View style={styles.sessionTop}>
            <View style={styles.stationRow}>
              <View style={styles.stationMark}><SignalMark size={30} /></View>
              <View style={{ flex: 1 }}>
                <Eyebrow>İSTASYON / {settings.stationId}</Eyebrow>
                <Text style={styles.stationName} numberOfLines={1}>{settings.alias}</Text>
              </View>
              <StatusPill state={pttState} />
            </View>
            <View style={styles.rule} />
            <View style={styles.sessionMeta}>
              <View><Text style={styles.metaLabel}>KANAL</Text><Text style={styles.metaValue}>CH {String(settings.channel).padStart(2, "0")}</Text></View>
              <View style={styles.metaSeparator} />
              <View style={{ flex: 1 }}><Text style={styles.metaLabel}>OTURUM</Text><Text style={styles.metaValue}>{statusLabel}</Text></View>
              <View style={[styles.signalIndicator, connected && styles.signalIndicatorOn]}>
                <View style={[styles.signalBar, { height: 5 }]} />
                <View style={[styles.signalBar, { height: 9 }]} />
                <View style={[styles.signalBar, { height: 13 }]} />
                <View style={[styles.signalBar, { height: 17 }]} />
              </View>
            </View>
          </View>
          {connectionMode === "demo" || !nativeAvailable ? (
            <View style={styles.demoNote}>
              <Ionicons name="information-circle-outline" size={17} color={Vox.amber} />
              <Text style={styles.demoText}>Önizleme modu: PTT etkileşimi yalnızca ekranda simüle edilir. Gerçek ses veya UDP yayını yapılmaz.</Text>
            </View>
          ) : null}
        </Panel>

        <View style={styles.pttSection}>
          <View style={[styles.orbit, isTalking && styles.orbitActive, isBusy && styles.orbitBusy]}>
            <View style={styles.orbitInner}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={connected ? "Basılı tutarak konuş" : "Önce radyo oturumuna bağlan"}
                accessibilityHint="Basılı tuttuğunuz sürece konuşma tuşu etkin kalır. Bırakınca gönderim sona erer."
                disabled={!connected || isBusy}
                onPressIn={pressIn}
                onPressOut={pressOut}
                style={({ pressed }) => [styles.pttButton, isTalking && styles.pttButtonActive, isBusy && styles.pttButtonBusy, pressed && styles.pttPressed]}
              >
                <Ionicons name={isBusy ? "volume-high-outline" : "radio-outline"} size={38} color={isTalking ? Vox.background : isBusy ? Vox.amber : Vox.cyan} />
                <Text style={[styles.pttButtonTitle, isTalking && { color: Vox.background }, isBusy && { color: Vox.amber }]}>{isTalking ? "KONUŞ" : isBusy ? "DİNLE" : "BASILI TUT"}</Text>
                <Text style={[styles.pttButtonSub, isTalking && { color: "#071018B0" }]}>{isBusy ? "KANALDA YAYIN VAR" : connected ? "PTT / PUSH TO TALK" : "ÖNCE AĞA BAĞLAN"}</Text>
              </Pressable>
            </View>
          </View>
          <View style={styles.pttFooter}>
            <View style={[styles.liveDot, isTalking && styles.liveDotOn]} />
            <Text style={styles.pttFooterText}>{isTalking ? "BIRAKINCA GÖNDERİM BİTER" : currentSpeaker && isBusy ? `${currentSpeaker} konuşuyor` : "TEK ELLE · BASILI TUTARAK KONUŞ"}</Text>
          </View>
        </View>

        <Panel style={styles.connectionPanel}>
          <View style={{ flex: 1 }}>
            <Eyebrow>YEREL AĞ OTURUMU</Eyebrow>
            <Text style={styles.connectionTitle}>{connected ? "Kanal dinlemede" : "Telsiz oturumu kapalı"}</Text>
            <Text style={styles.connectionSub}>{connected ? `${settings.group}:${settings.port} · eş istasyonlar aynı Wi-Fi/hotspot'ta olmalı` : "Tuşa basınca izin istemek yerine önce oturumu başlatın."}</Text>
          </View>
          <Pressable accessibilityRole="button" onPress={connected ? disconnect : connect} style={[styles.connectButton, connected && styles.disconnectButton]}>
            <Ionicons name={connected ? "power" : "flash-outline"} size={18} color={connected ? Vox.coral : Vox.background} />
            <Text style={[styles.connectText, connected && { color: Vox.coral }]}>{connected ? "KES" : nativeAvailable ? "BAĞLAN" : "DEMO"}</Text>
          </Pressable>
        </Panel>

        <Pressable onPress={() => router.push("/(tabs)/settings")} style={styles.settingsLink}>
          <Ionicons name="options-outline" size={16} color={Vox.cyan} />
          <Text style={styles.settingsLinkText}>Ağ, istasyon ve güvenlik ayarları</Text>
          <Ionicons name="chevron-forward" size={16} color={Vox.muted} />
        </Pressable>

        <View style={styles.footerNote}>
          <Ionicons name="wifi-outline" size={15} color={Vox.muted} />
          <Text style={styles.footerNoteText}>Ses/mesaj LAN multicast ile taşınır. Android sahada özel native derleme ve gerçek cihaz testi gerektirir.</Text>
        </View>
      </ScrollView>
      <Toast message={toast} onDismiss={dismissToast} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  scrollContent: { paddingBottom: 18, gap: 16 },
  sessionPanel: { padding: 15, gap: 13 },
  sessionTop: { gap: 12 },
  stationRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  stationMark: { width: 42, height: 42, borderRadius: 13, backgroundColor: Vox.raised, borderWidth: 1, borderColor: Vox.border, alignItems: "center", justifyContent: "center" },
  stationName: { color: Vox.text, fontSize: 15, fontWeight: "800", marginTop: 4 },
  rule: { height: 1, backgroundColor: Vox.border },
  sessionMeta: { flexDirection: "row", alignItems: "center", gap: 13 },
  metaLabel: { color: Vox.dim, fontSize: 9, fontWeight: "800", letterSpacing: 1.3 },
  metaValue: { color: Vox.text, fontSize: 11, fontWeight: "800", marginTop: 3 },
  metaSeparator: { height: 28, width: 1, backgroundColor: Vox.border },
  signalIndicator: { flexDirection: "row", gap: 3, alignItems: "flex-end", height: 17 },
  signalIndicatorOn: { opacity: 1 },
  signalBar: { width: 3, borderRadius: 2, backgroundColor: Vox.cyan },
  demoNote: { borderRadius: 10, borderWidth: 1, borderColor: "#F4B85B55", backgroundColor: "#F4B85B0C", padding: 10, flexDirection: "row", gap: 8, alignItems: "flex-start" },
  demoText: { color: Vox.amber, fontSize: 11, fontWeight: "600", lineHeight: 15, flex: 1 },
  pttSection: { alignItems: "center", paddingTop: 5, paddingBottom: 2 },
  orbit: { width: 247, height: 247, borderRadius: 124, borderWidth: 1, borderColor: "#37E6D044", alignItems: "center", justifyContent: "center", backgroundColor: "#37E6D008" },
  orbitActive: { borderColor: "#FF6B6388", backgroundColor: "#FF6B6310" },
  orbitBusy: { borderColor: "#F4B85B88", backgroundColor: "#F4B85B10" },
  orbitInner: { width: 220, height: 220, borderRadius: 110, borderWidth: 1, borderColor: Vox.border, alignItems: "center", justifyContent: "center", backgroundColor: "#09131B" },
  pttButton: { width: 194, height: 194, borderRadius: 98, borderWidth: 2, borderColor: Vox.cyan, backgroundColor: "#0F242B", alignItems: "center", justifyContent: "center", gap: 7, shadowColor: Vox.cyan, shadowOpacity: 0.17, shadowRadius: 22, elevation: 8 },
  pttButtonActive: { backgroundColor: Vox.coral, borderColor: "#FFB2A8", shadowColor: Vox.coral, shadowOpacity: 0.3 },
  pttButtonBusy: { backgroundColor: "#251F17", borderColor: Vox.amber },
  pttPressed: { transform: [{ scale: 0.97 }] },
  pttButtonTitle: { color: Vox.cyan, fontSize: 19, fontWeight: "900", letterSpacing: 1.1 },
  pttButtonSub: { color: Vox.muted, fontSize: 8, fontWeight: "800", letterSpacing: 1 },
  pttFooter: { marginTop: 12, flexDirection: "row", alignItems: "center", gap: 7 },
  liveDot: { width: 6, height: 6, borderRadius: 4, backgroundColor: Vox.dim },
  liveDotOn: { backgroundColor: Vox.coral },
  pttFooterText: { color: Vox.muted, fontSize: 9, fontWeight: "800", letterSpacing: 1 },
  connectionPanel: { flexDirection: "row", alignItems: "center", gap: 10 },
  connectionTitle: { color: Vox.text, fontSize: 14, fontWeight: "800", marginTop: 6 },
  connectionSub: { color: Vox.muted, fontSize: 10, lineHeight: 14, marginTop: 4 },
  connectButton: { width: 88, minHeight: 48, borderRadius: 13, backgroundColor: Vox.cyan, alignItems: "center", justifyContent: "center", gap: 2 },
  disconnectButton: { backgroundColor: "#FF6B6314", borderWidth: 1, borderColor: "#FF6B6366" },
  connectText: { color: Vox.background, fontSize: 10, fontWeight: "900", letterSpacing: 0.8 },
  settingsLink: { minHeight: 42, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 4 },
  settingsLinkText: { color: Vox.cyan, fontSize: 12, fontWeight: "700", flex: 1 },
  footerNote: { flexDirection: "row", gap: 8, alignItems: "flex-start", paddingHorizontal: 3 },
  footerNoteText: { color: Vox.dim, fontSize: 10, lineHeight: 14, flex: 1 },
});
