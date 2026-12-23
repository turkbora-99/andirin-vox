import { Ionicons } from "@expo/vector-icons";
import { useEffect } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type PressableProps, type TextProps, type ViewProps } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { RadioStateColor, Vox } from "@/constants/vox-theme";
import type { PttState } from "@/src/ptt/state-machine";

export function Screen({ children, scroll = false, style, fullBleed = false }: { children: React.ReactNode; scroll?: boolean; style?: ViewProps["style"]; fullBleed?: boolean }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.screen, { paddingTop: fullBleed ? insets.top : Math.max(insets.top, 10) }, fullBleed && styles.fullBleed, style]}>
      {children}
    </View>
  );
}

export function Panel({ children, style, ...props }: ViewProps) {
  return <View {...props} style={[styles.panel, style]}>{children}</View>;
}

export function Eyebrow({ children, style }: { children: React.ReactNode; style?: TextProps["style"] }) {
  return <Text style={[styles.eyebrow, style]}>{children}</Text>;
}

export function ScreenTitle({ title, subtitle, icon }: { title: string; subtitle: string; icon?: keyof typeof Ionicons.glyphMap }) {
  return (
    <View style={styles.titleRow}>
      <View style={styles.titleCopy}>
        <Eyebrow>ANDIRIN VOX / SAHA TERMİNALİ</Eyebrow>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.subtitle}>{subtitle}</Text>
      </View>
      <View style={styles.titleMark}>
        {icon ? <Ionicons name={icon} size={24} color={Vox.cyan} /> : <SignalMark />}
      </View>
    </View>
  );
}

export function SignalMark({ color = Vox.cyan, size = 28 }: { color?: string; size?: number }) {
  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <Ionicons name="radio-outline" size={size * 0.72} color={color} />
      <View style={[styles.markPeak, { borderColor: color }]} />
    </View>
  );
}

export function StatusPill({ state, label }: { state: PttState | "CONNECTING" | "ERROR" | "WARNING"; label?: string }) {
  const color = RadioStateColor[state] ?? Vox.cyan;
  const text = label ?? ({ IDLE: "HAZIR", TRANSMITTING: "YAYINDA", RECEIVING: "DİNLİYOR", CHANNEL_BUSY: "KANAL MEŞGUL", CONNECTING: "BAĞLANIYOR", ERROR: "HATA", WARNING: "UYARI" } as const)[state];
  return (
    <View style={[styles.pill, { borderColor: `${color}66`, backgroundColor: `${color}12` }]}>
      <View style={[styles.pillDot, { backgroundColor: color }]} />
      <Text style={[styles.pillText, { color }]}>{text}</Text>
    </View>
  );
}

export function PrimaryButton({ title, onPress, icon, loading = false, disabled = false, style, ...props }: {
  title: string;
  onPress: () => void;
  icon?: keyof typeof Ionicons.glyphMap;
  loading?: boolean;
  disabled?: boolean;
  style?: PressableProps["style"];
} & Omit<PressableProps, "onPress" | "style">) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      disabled={disabled || loading}
      {...props}
      style={(state) => [styles.primaryButton, (disabled || loading) && styles.disabledButton, typeof style === "function" ? style(state) : style]}
    >
      {loading ? <ActivityIndicator color={Vox.background} /> : icon ? <Ionicons name={icon} size={18} color={Vox.background} /> : null}
      <Text style={styles.primaryButtonText}>{title}</Text>
    </Pressable>
  );
}

export function OutlineButton({ title, onPress, icon, style, disabled = false }: {
  title: string;
  onPress: () => void;
  icon?: keyof typeof Ionicons.glyphMap;
  style?: ViewProps["style"];
  disabled?: boolean;
}) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} disabled={disabled} style={[styles.outlineButton, disabled && styles.disabledOutline, style]}>
      {icon ? <Ionicons name={icon} size={17} color={disabled ? Vox.dim : Vox.cyan} /> : null}
      <Text style={[styles.outlineButtonText, disabled && { color: Vox.dim }]}>{title}</Text>
    </Pressable>
  );
}

export function Toast({ message, onDismiss }: { message: string | null; onDismiss: () => void }) {
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(onDismiss, 3_200);
    return () => clearTimeout(timer);
  }, [message, onDismiss]);
  if (!message) return null;
  return (
    <View accessibilityLiveRegion="polite" style={styles.toast}>
      <Ionicons name="information-circle" size={18} color={Vox.cyan} />
      <Text style={styles.toastText}>{message}</Text>
    </View>
  );
}

export const common = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center" },
  spaceBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  code: { fontVariant: ["tabular-nums"], fontFamily: "monospace" },
});

const styles = StyleSheet.create({
  screen: { flex: 1, width: "100%", maxWidth: 520, alignSelf: "center", backgroundColor: Vox.background, paddingHorizontal: 18, paddingBottom: 12, gap: 18 },
  fullBleed: { paddingHorizontal: 0, paddingBottom: 0, gap: 0 },
  panel: { backgroundColor: Vox.surface, borderColor: Vox.border, borderWidth: 1, borderRadius: 18, padding: 16 },
  eyebrow: { color: Vox.cyan, fontSize: 10, fontWeight: "800", letterSpacing: 1.7 },
  titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 1 },
  titleCopy: { flex: 1, gap: 5 },
  title: { color: Vox.text, fontSize: 29, fontWeight: "800", letterSpacing: -0.8 },
  subtitle: { color: Vox.muted, fontSize: 13, lineHeight: 18 },
  titleMark: { height: 48, width: 48, borderRadius: 16, borderColor: Vox.border, borderWidth: 1, backgroundColor: Vox.surface, alignItems: "center", justifyContent: "center", marginLeft: 12 },
  markPeak: { position: "absolute", top: 1, width: 8, height: 8, borderTopWidth: 2, borderLeftWidth: 2, transform: [{ rotate: "45deg" }] },
  pill: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 11, paddingVertical: 7, borderRadius: 999, borderWidth: 1 },
  pillDot: { width: 7, height: 7, borderRadius: 5 },
  pillText: { fontSize: 10, fontWeight: "900", letterSpacing: 1.1 },
  primaryButton: { minHeight: 52, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 9, paddingHorizontal: 18, paddingVertical: 14, borderRadius: 14, backgroundColor: Vox.cyan },
  primaryButtonText: { color: Vox.background, fontSize: 13, fontWeight: "900", letterSpacing: 0.8 },
  disabledButton: { opacity: 0.48 },
  outlineButton: { minHeight: 46, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 14, paddingVertical: 11, borderRadius: 13, backgroundColor: Vox.surface, borderColor: Vox.border, borderWidth: 1 },
  outlineButtonText: { color: Vox.cyan, fontSize: 12, fontWeight: "800", letterSpacing: 0.45 },
  disabledOutline: { opacity: 0.5 },
  toast: { position: "absolute", zIndex: 30, bottom: 18, left: 18, right: 18, minHeight: 48, borderRadius: 13, paddingHorizontal: 14, paddingVertical: 12, backgroundColor: Vox.elevated, borderColor: Vox.cyan, borderWidth: 1, flexDirection: "row", alignItems: "center", gap: 9 },
  toastText: { color: Vox.text, flex: 1, fontSize: 12, lineHeight: 17, fontWeight: "600" },
});
