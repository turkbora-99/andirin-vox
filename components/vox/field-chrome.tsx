import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Circle, Line } from "react-native-svg";

import { Vox } from "@/constants/vox-theme";
import type { PttState } from "@/src/ptt/state-machine";

type Mode = "disconnected" | "native" | "demo";

export function FieldTopBar({ callSign, channel, connected, mode, state, infoTitle, infoItems }: {
  callSign: string;
  channel: number;
  connected: boolean;
  mode: Mode;
  state: PttState;
  infoTitle: string;
  infoItems: string[];
}) {
  const [infoOpen, setInfoOpen] = useState(false);
  const linkLabel = !connected ? "KAPALI" : mode === "native" ? "LAN" : "DEMO";
  const ledColor = !connected ? Vox.dim : mode === "native" ? Vox.green : Vox.amber;
  return <>
    <View style={styles.topBar}>
      <Ionicons name="radio-outline" size={18} color={Vox.cyan} />
      <Text numberOfLines={1} style={styles.callSign}>{callSign || "ANDIRIN VOX"}</Text>
      <View style={styles.channelBadge}><Text style={styles.channelText}>CH {String(channel).padStart(2, "0")}</Text></View>
      <View accessibilityLabel={`Ağ ${linkLabel}`} style={styles.linkStatus}>
        <View style={[styles.led, { backgroundColor: ledColor }]} />
        <Text style={[styles.linkText, { color: ledColor }]}>{linkLabel}</Text>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel={`${infoTitle} bilgisi`} onPress={() => setInfoOpen(true)} hitSlop={8} style={styles.infoButton}>
        <Ionicons name="information-circle-outline" size={20} color={Vox.muted} />
      </Pressable>
    </View>
    <InfoModal visible={infoOpen} title={infoTitle} items={infoItems} onClose={() => setInfoOpen(false)} />
  </>;
}

export function InfoModal({ visible, title, items, onClose }: { visible: boolean; title: string; items: string[]; onClose: () => void }) {
  return <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
    <View style={styles.modalShade}>
      <View style={styles.modalCard}>
        <View style={styles.modalHeader}><Text style={styles.modalTitle}>{title}</Text><Pressable accessibilityRole="button" accessibilityLabel="Bilgiyi kapat" onPress={onClose} style={styles.closeButton}><Ionicons name="close" size={20} color={Vox.text} /></Pressable></View>
        {items.map((item, index) => <View key={`${index}-${item}`} style={styles.infoRow}><View style={styles.infoBullet} /><Text style={styles.infoText}>{item}</Text></View>)}
        <Pressable accessibilityRole="button" onPress={onClose} style={styles.doneButton}><Text style={styles.doneText}>ANLADIM</Text></Pressable>
      </View>
    </View>
  </Modal>;
}

export function StateBadge({ label, tone = "muted", icon }: { label: string; tone?: "ready" | "tx" | "rx" | "busy" | "error" | "muted"; icon?: keyof typeof Ionicons.glyphMap }) {
  const color = ({ ready: Vox.lime, tx: Vox.coral, rx: Vox.green, busy: Vox.amber, error: Vox.coral, muted: Vox.muted } as const)[tone];
  return <View style={[styles.stateBadge, { borderColor: `${color}55`, backgroundColor: `${color}12` }]}>
    {icon ? <Ionicons name={icon} size={13} color={color} /> : <View style={[styles.led, { backgroundColor: color }]} />}
    <Text style={[styles.stateText, { color }]}>{label}</Text>
  </View>;
}

export function AudioSpectrum({ dbfs, active, size = 204 }: { dbfs: number | null; active: boolean; size?: number }) {
  const center = size / 2;
  const amp = dbfs == null ? 0 : Math.max(0, Math.min(1, (dbfs + 60) / 60));
  const lines = Array.from({ length: 36 }, (_, index) => {
    const angle = (Math.PI * 2 * index) / 36 - Math.PI / 2;
    const modulation = 0.56 + 0.44 * Math.abs(Math.sin(index * 1.71));
    const inner = center - 7;
    const outer = inner - (active ? 7 + amp * 13 * modulation : 4);
    return { x1: center + Math.cos(angle) * inner, y1: center + Math.sin(angle) * inner, x2: center + Math.cos(angle) * outer, y2: center + Math.sin(angle) * outer };
  });
  const color = active ? Vox.coral : Vox.cyan;
  return <Svg
    pointerEvents="none"
    width={size}
    height={size}
    style={[styles.spectrum, { width: size, height: size, marginLeft: -center, marginTop: -center }]}
  >
    <Circle cx={center} cy={center} r={center - 28} fill="none" stroke={`${color}33`} strokeWidth="1" />
    {lines.map((line, index) => <Line key={index} {...line} stroke={color} strokeWidth={index % 3 === 0 ? 2.4 : 1.4} strokeLinecap="round" opacity={active ? 0.46 + amp * 0.5 : 0.32} />)}
  </Svg>;
}

export function CountdownRing({ progress, primary, secondary, diameter = 62 }: { progress: number; primary: string; secondary: string; diameter?: number }) {
  const stroke = 4;
  const radius = (diameter - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const normalized = Math.max(0, Math.min(1, progress));
  return <View style={{ width: diameter, height: diameter, alignItems: "center", justifyContent: "center" }}>
    <Svg width={diameter} height={diameter} style={StyleSheet.absoluteFill}>
      <Circle cx={diameter / 2} cy={diameter / 2} r={radius} stroke={Vox.border} strokeWidth={stroke} fill="none" />
      <Circle cx={diameter / 2} cy={diameter / 2} r={radius} stroke={normalized > 0.82 ? Vox.coral : Vox.cyan} strokeWidth={stroke} strokeDasharray={`${circumference * normalized} ${circumference}`} strokeLinecap="round" transform={`rotate(-90 ${diameter / 2} ${diameter / 2})`} fill="none" />
    </Svg>
    <Text style={styles.timerPrimary}>{primary}</Text><Text style={styles.timerSecondary}>{secondary}</Text>
  </View>;
}

const styles = StyleSheet.create({
  spectrum: { position: "absolute", left: "50%", top: "50%" },
  topBar: { minHeight: 46, flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 12, borderRadius: 14, borderWidth: 1, borderColor: Vox.border, backgroundColor: Vox.surface },
  callSign: { flex: 1, minWidth: 44, color: Vox.text, fontSize: 13, fontWeight: "900", letterSpacing: 0.2 },
  channelBadge: { paddingHorizontal: 9, minHeight: 28, alignItems: "center", justifyContent: "center", borderRadius: 9, borderWidth: 1, borderColor: `${Vox.cyan}66`, backgroundColor: `${Vox.cyan}12` },
  channelText: { color: Vox.cyan, fontSize: 10, fontWeight: "900", fontVariant: ["tabular-nums"] },
  linkStatus: { flexDirection: "row", alignItems: "center", gap: 5, minWidth: 54 },
  led: { width: 7, height: 7, borderRadius: 4 },
  linkText: { fontSize: 9, fontWeight: "900", letterSpacing: 0.5 },
  infoButton: { width: 30, height: 34, alignItems: "center", justifyContent: "center" },
  modalShade: { flex: 1, padding: 22, justifyContent: "center", backgroundColor: "#000000B8" },
  modalCard: { backgroundColor: Vox.elevated, borderColor: Vox.border, borderWidth: 1, borderRadius: 20, padding: 18, gap: 14, maxWidth: 480, width: "100%", alignSelf: "center" },
  modalHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  modalTitle: { flex: 1, color: Vox.text, fontSize: 18, fontWeight: "900" },
  closeButton: { width: 38, height: 38, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: Vox.raised },
  infoRow: { flexDirection: "row", alignItems: "flex-start", gap: 9 },
  infoBullet: { width: 6, height: 6, marginTop: 6, borderRadius: 3, backgroundColor: Vox.cyan },
  infoText: { flex: 1, color: Vox.muted, fontSize: 13, lineHeight: 19 },
  doneButton: { minHeight: 46, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: Vox.cyan, marginTop: 2 },
  doneText: { color: Vox.background, fontSize: 11, fontWeight: "900", letterSpacing: 1 },
  stateBadge: { minHeight: 28, flexDirection: "row", alignItems: "center", gap: 6, borderWidth: 1, borderRadius: 999, paddingHorizontal: 9 },
  stateText: { fontSize: 9, fontWeight: "900", letterSpacing: 0.6 },
  timerPrimary: { color: Vox.text, fontSize: 12, fontWeight: "900", fontVariant: ["tabular-nums"] },
  timerSecondary: { color: Vox.muted, fontSize: 7, fontWeight: "800", letterSpacing: 0.7 },
});
