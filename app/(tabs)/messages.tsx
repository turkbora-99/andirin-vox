import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { FieldTopBar } from "@/components/vox/field-chrome";
import { ActiveStations } from "@/components/vox/ActiveStations";
import { Eyebrow, Screen, Toast } from "@/components/vox/ui";
import { Vox } from "@/constants/vox-theme";
import { formatCoordinates, useRadio } from "@/lib/radio-context";

const QUICK_TEMPLATES = ["TAMAM", "BEKLEMEDE", "KONUMA GEÇ", "ACİL DURUM"] as const;

function timeLabel(timestampMs: number) {
  try { return new Intl.DateTimeFormat("tr-TR", { hour: "2-digit", minute: "2-digit" }).format(timestampMs); }
  catch { return new Date(timestampMs).toLocaleTimeString().slice(0, 5); }
}

export default function MessagesScreen() {
  const [draft, setDraft] = useState("");
  const { messages, connected, connectionMode, settings, pttState, stations, wifiStatus, localReady, connectionStatus, sendText, openLocation, copyLocation, toast, dismissToast, showToast, markMessagesRead } = useRadio();
  const orderedMessages = useMemo(() => [...messages].reverse(), [messages]);

  useFocusEffect(useCallback(() => {
    markMessagesRead();
  }, [markMessagesRead]));

  const submit = () => {
    const text = draft.trim();
    if (!text) return;
    try {
      // Context-owned failures already produce a status toast; preserve the draft unless accepted.
      if (sendText(text)) setDraft("");
    } catch {
      showToast("Mesaj gönderilemedi; taslak korundu.");
    }
  };

  return (
    <Screen style={styles.screen}>
      <FieldTopBar
        callSign={settings.stationId}
        channel={settings.channel}
        connected={connectionMode === "native" ? connected && stations.length > 0 : connected}
        mode={connectionMode}
        state={pttState}
        infoTitle="Mesaj güvenliği"
        infoItems={[
          "HMAC, mesajın kaynağını doğrular ve paket bütünlüğünü denetler; içeriği gizlemez.",
          "WAN/HYBRID modlarında AES-GCM zorunludur; LAN'da ayarlardan seçilir.",
          "WAN'da aynı Wi‑Fi gerekmez; eş istasyonlarda aynı anahtar ve kanal ayarları gerekir.",
          "Önizleme (DEMO) mesajları başka cihazlara göndermez.",
        ]}
      />

      <View style={styles.headingRow}>
        <View style={styles.headingCopy}>
          <Eyebrow>SAHA İLETİŞİMİ</Eyebrow>
          <Text style={styles.title}>Mesajlar</Text>
        </View>
        <View style={styles.securityBadges}>
          <View accessibilityLabel="HMAC: kimlik doğrulama ve bütünlük" style={styles.hmacBadge}>
            <Ionicons name="shield-checkmark-outline" size={15} color={Vox.lime} />
            <Text style={styles.hmacText}>HMAC · AUTH</Text>
          </View>
          <View accessibilityLabel={`AES-GCM şifreleme ${settings.encryptionEnabled ? "açık" : "kapalı"}`} style={styles.aesBadge}>
            <Ionicons name={settings.encryptionEnabled ? "lock-closed-outline" : "lock-open-outline"} size={13} color={Vox.muted} />
            <Text style={styles.aesText}>AES-GCM {settings.encryptionEnabled ? "AÇIK" : "KAPALI"}</Text>
          </View>
        </View>
      </View>

      {connectionMode === "demo" ? (
        <View style={styles.demoNote}>
          <Ionicons name="information-circle-outline" size={17} color={Vox.amber} />
          <Text style={styles.demoText}>DEMO · Mesajlar yalnızca bu önizlemede kalır.</Text>
        </View>
      ) : null}

      <ActiveStations stations={stations} connected={connected} localReady={localReady} connectionMode={connectionMode} networkMode={settings.networkMode} wifiStatus={wifiStatus} connectionStatus={connectionStatus} compact />

      <View style={styles.templateSection}>
        <View style={styles.templateHeader}>
          <Eyebrow>HIZLI ŞABLONLAR</Eyebrow>
          <Text style={styles.templateHint}>Taslağa ekle</Text>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.templateList} keyboardShouldPersistTaps="handled">
          {QUICK_TEMPLATES.map((template) => (
            <Pressable
              key={template}
              accessibilityRole="button"
              accessibilityLabel={`Şablonu mesaja ekle: ${template}`}
              accessibilityHint="Mesaj taslağına ekler; kendiliğinden göndermez."
              onPress={() => setDraft(template.slice(0, 180))}
              style={({ pressed }) => [styles.templateButton, pressed && styles.pressed]}
            >
              <Text style={styles.templateText}>{template}</Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>

      <KeyboardAvoidingView style={styles.body} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={90}>
        <ScrollView style={styles.messageList} contentContainerStyle={[styles.messageContent, orderedMessages.length === 0 && styles.emptyContent]} keyboardShouldPersistTaps="handled">
          {orderedMessages.length === 0 ? (
            <View style={styles.emptyState}>
              <View style={styles.emptyIcon}><Ionicons name="chatbubble-ellipses-outline" size={25} color={Vox.cyan} /></View>
              <Text style={styles.emptyTitle}>Henüz mesaj yok</Text>
              <Text style={styles.emptyText}>Kanal mesajları ve paylaşılan koordinatlar burada görünür.</Text>
            </View>
          ) : orderedMessages.map((message) => (
            <View key={message.id} style={[styles.messageRow, message.local && styles.messageRowLocal]}>
              <View style={[styles.avatar, message.local && styles.avatarLocal]}><Text style={styles.avatarText}>{message.local ? "S" : message.senderName.slice(0, 1).toUpperCase()}</Text></View>
              <View style={[styles.bubble, message.local && styles.bubbleLocal]}>
                <View style={styles.bubbleHeader}>
                  <Text numberOfLines={1} style={styles.sender}>{message.local ? `SİZ / ${settings.alias}` : message.senderName}</Text>
                  <Text style={styles.timestamp}>{timeLabel(message.timestampMs)}</Text>
                </View>
                <Text style={styles.messageText}>{message.text}</Text>
                {message.location ? (
                  <View style={styles.locationCard}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Koordinatları haritada aç: ${formatCoordinates(message.location.latitude, message.location.longitude)}`}
                      accessibilityHint="Harita uygulamasında açar."
                      onPress={() => void openLocation(message.location!)}
                      style={({ pressed }) => [styles.coordinateButton, pressed && styles.pressed]}
                    >
                      <Ionicons name="navigate" size={17} color={Vox.cyan} />
                      <View style={styles.coordinateCopy}>
                        <Text style={styles.coordinateText}>{formatCoordinates(message.location.latitude, message.location.longitude)}</Text>
                        <Text style={styles.coordinateHint}>Haritada aç</Text>
                      </View>
                      <Ionicons name="open-outline" size={17} color={Vox.cyan} />
                    </Pressable>
                    <Text style={styles.locationAccuracy}>Doğruluk ±{message.location.accuracyM == null ? "—" : `${Math.round(message.location.accuracyM)} m`}{message.location.altitudeM == null ? "" : ` · ${Math.round(message.location.altitudeM)} m rakım`}</Text>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Koordinatları kopyala: ${formatCoordinates(message.location.latitude, message.location.longitude)}`}
                      onPress={() => void copyLocation(message.location)}
                      style={({ pressed }) => [styles.copyButton, pressed && styles.pressed]}
                    >
                      <Ionicons name="copy-outline" size={16} color={Vox.cyan} />
                      <Text style={styles.copyButtonText}>Koordinatları kopyala</Text>
                    </Pressable>
                  </View>
                ) : null}
              </View>
            </View>
          ))}
        </ScrollView>

        <View style={styles.composerPanel}>
          <View style={styles.composerHeader}>
            <Eyebrow>YENİ MESAJ</Eyebrow>
            <Text style={styles.counter}>{draft.length}/180</Text>
          </View>
          <View style={styles.composerRow}>
            <TextInput
              accessibilityLabel="Mesaj metni"
              value={draft}
              onChangeText={(value) => setDraft(value.slice(0, 180))}
              placeholder="İstasyonlara mesaj yaz…"
              placeholderTextColor={Vox.dim}
              multiline
              maxLength={180}
              editable
              returnKeyType="send"
              blurOnSubmit
              onSubmitEditing={submit}
              style={styles.input}
            />
            <Pressable accessibilityRole="button" accessibilityLabel="Mesajı gönder" onPress={submit} disabled={!connected || !draft.trim()} style={({ pressed }) => [styles.sendButton, (!connected || !draft.trim()) && styles.sendDisabled, pressed && connected && !!draft.trim() && styles.pressed]}>
              <Ionicons name="arrow-up" size={22} color={Vox.background} />
            </Pressable>
          </View>
          <Text style={styles.composerFoot}>En çok 180 karakter · HMAC doğrular, içeriği gizlemez.</Text>
        </View>
      </KeyboardAvoidingView>
      <Toast message={toast} onDismiss={dismissToast} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { gap: 9 },
  headingRow: { minHeight: 46, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  headingCopy: { gap: 3 },
  title: { color: Vox.text, fontSize: 22, lineHeight: 27, fontWeight: "800", letterSpacing: -0.4 },
  securityBadges: { alignItems: "flex-end", gap: 5 },
  hmacBadge: { minHeight: 29, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 9, borderRadius: 9, borderWidth: 1, borderColor: `${Vox.lime}55`, backgroundColor: `${Vox.lime}10` },
  hmacText: { color: Vox.lime, fontSize: 10, fontWeight: "900", letterSpacing: 0.4 },
  aesBadge: { flexDirection: "row", alignItems: "center", gap: 5 },
  aesText: { color: Vox.muted, fontSize: 9, fontWeight: "800", letterSpacing: 0.3 },
  demoNote: { minHeight: 38, flexDirection: "row", gap: 8, alignItems: "center", borderRadius: 10, paddingHorizontal: 10, paddingVertical: 7, borderWidth: 1, borderColor: "#F4B85B55", backgroundColor: "#F4B85B0C" },
  demoText: { color: Vox.amber, fontSize: 11, lineHeight: 15, fontWeight: "700", flex: 1 },
  templateSection: { gap: 6 },
  templateHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  templateHint: { color: Vox.dim, fontSize: 10, fontWeight: "600" },
  templateList: { gap: 7, paddingRight: 4 },
  templateButton: { minHeight: 42, justifyContent: "center", paddingHorizontal: 13, borderRadius: 12, borderWidth: 1, borderColor: Vox.border, backgroundColor: Vox.surface },
  templateText: { color: Vox.text, fontSize: 12, fontWeight: "800", letterSpacing: 0.25 },
  pressed: { opacity: 0.72 },
  body: { flex: 1, minHeight: 180, gap: 9 },
  messageList: { flex: 1 },
  messageContent: { paddingVertical: 6, gap: 11 },
  emptyContent: { flexGrow: 1, justifyContent: "center" },
  emptyState: { alignItems: "center", paddingHorizontal: 22, gap: 9 },
  emptyIcon: { width: 54, height: 54, borderRadius: 18, backgroundColor: Vox.surface, borderWidth: 1, borderColor: Vox.border, alignItems: "center", justifyContent: "center", marginBottom: 3 },
  emptyTitle: { color: Vox.text, fontSize: 17, fontWeight: "800" },
  emptyText: { color: Vox.muted, fontSize: 13, lineHeight: 19, textAlign: "center" },
  messageRow: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  messageRowLocal: { flexDirection: "row-reverse" },
  avatar: { width: 32, height: 32, borderRadius: 11, backgroundColor: Vox.raised, borderWidth: 1, borderColor: Vox.border, alignItems: "center", justifyContent: "center" },
  avatarLocal: { backgroundColor: `${Vox.cyan}22`, borderColor: `${Vox.cyan}55` },
  avatarText: { color: Vox.text, fontSize: 11, fontWeight: "900" },
  bubble: { maxWidth: "88%", minWidth: 110, backgroundColor: Vox.surface, borderRadius: 15, borderBottomLeftRadius: 4, borderWidth: 1, borderColor: Vox.border, padding: 11, gap: 7 },
  bubbleLocal: { backgroundColor: "#102729", borderColor: "#37E6D044", borderBottomLeftRadius: 15, borderBottomRightRadius: 4 },
  bubbleHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 9 },
  sender: { color: Vox.cyan, fontSize: 10, fontWeight: "900", letterSpacing: 0.3, flex: 1 },
  timestamp: { color: Vox.dim, fontSize: 10, fontVariant: ["tabular-nums"] },
  messageText: { color: Vox.text, fontSize: 15, lineHeight: 21 },
  locationCard: { borderTopColor: Vox.border, borderTopWidth: 1, marginTop: 3, paddingTop: 7, gap: 4 },
  coordinateButton: { minHeight: 50, flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 9, borderRadius: 11, borderWidth: 1, borderColor: `${Vox.cyan}44`, backgroundColor: `${Vox.cyan}0A` },
  coordinateCopy: { flex: 1, gap: 2 },
  coordinateText: { color: Vox.cyan, fontSize: 14, fontWeight: "800", fontVariant: ["tabular-nums"] },
  coordinateHint: { color: Vox.muted, fontSize: 10, fontWeight: "700" },
  locationAccuracy: { color: Vox.muted, fontSize: 11, lineHeight: 15, marginTop: 2 },
  copyButton: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 9, borderRadius: 10, marginTop: 1 },
  copyButtonText: { color: Vox.cyan, fontSize: 12, fontWeight: "800" },
  composerPanel: { backgroundColor: Vox.surface, borderColor: Vox.border, borderWidth: 1, borderRadius: 16, padding: 11, gap: 8 },
  composerHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  counter: { color: Vox.dim, fontSize: 11, fontWeight: "800", fontVariant: ["tabular-nums"] },
  composerRow: { minHeight: 50, flexDirection: "row", alignItems: "flex-end", gap: 8 },
  input: { flex: 1, maxHeight: 96, minHeight: 48, color: Vox.text, fontSize: 16, lineHeight: 21, paddingHorizontal: 12, paddingVertical: 12, borderRadius: 12, backgroundColor: Vox.background, borderColor: Vox.border, borderWidth: 1 },
  sendButton: { width: 50, height: 50, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: Vox.cyan },
  sendDisabled: { opacity: 0.35 },
  composerFoot: { color: Vox.dim, fontSize: 10, lineHeight: 14 },
});
