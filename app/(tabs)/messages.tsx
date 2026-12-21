import { Ionicons } from "@expo/vector-icons";
import { useMemo, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { Eyebrow, Screen, ScreenTitle, StatusPill, Toast } from "@/components/vox/ui";
import { Vox } from "@/constants/vox-theme";
import { formatCoordinates, useRadio } from "@/lib/radio-context";

function timeLabel(timestampMs: number) {
  try { return new Intl.DateTimeFormat("tr-TR", { hour: "2-digit", minute: "2-digit" }).format(timestampMs); }
  catch { return new Date(timestampMs).toLocaleTimeString().slice(0, 5); }
}

export default function MessagesScreen() {
  const [draft, setDraft] = useState("");
  const { messages, connected, connectionMode, settings, sendText, openLocation, copyLocation, toast, dismissToast } = useRadio();
  const orderedMessages = useMemo(() => [...messages].reverse(), [messages]);

  const submit = () => {
    if (!draft.trim()) return;
    if (sendText(draft)) setDraft("");
  };

  return (
    <Screen style={styles.screen}>
      <ScreenTitle title="Mesajlar" subtitle="Kısa metin ve konum paketleri · kanal bazlı" icon="chatbubble-ellipses-outline" />
      <View style={styles.connectionLine}>
        <StatusPill state={connected ? "IDLE" : "WARNING"} label={connected ? connectionMode === "demo" ? "ÖNİZLEME" : "YEREL OTURUM AÇIK" : "OTURUM KAPALI"} />
        <Text style={styles.channelText}>CH {String(settings.channel).padStart(2, "0")}</Text>
      </View>
      {connectionMode === "demo" ? <View style={styles.demoNote}><Ionicons name="information-circle-outline" size={15} color={Vox.amber} /><Text style={styles.demoText}>Demo mesajları başka cihazlara gönderilmez.</Text></View> : null}

      <KeyboardAvoidingView style={styles.body} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={90}>
        <ScrollView style={styles.messageList} contentContainerStyle={[styles.messageContent, orderedMessages.length === 0 && styles.emptyContent]} keyboardShouldPersistTaps="handled">
          {orderedMessages.length === 0 ? (
            <View style={styles.emptyState}>
              <View style={styles.emptyIcon}><Ionicons name="radio-outline" size={26} color={Vox.cyan} /></View>
              <Eyebrow>HMAC DOĞRULAMALI / HAZIR</Eyebrow>
              <Text style={styles.emptyTitle}>Henüz mesaj yok</Text>
              <Text style={styles.emptyText}>Kısa metinler ve kullanıcı isteğiyle paylaşılan koordinatlar, aynı LAN oturumundaki istasyonlara gönderilir.</Text>
            </View>
          ) : orderedMessages.map((message) => (
            <View key={message.id} style={[styles.messageRow, message.local && styles.messageRowLocal]}>
              <View style={[styles.avatar, message.local && styles.avatarLocal]}><Text style={styles.avatarText}>{message.local ? "S" : message.senderName.slice(0, 1).toUpperCase()}</Text></View>
              <View style={[styles.bubble, message.local && styles.bubbleLocal]}>
                <View style={styles.bubbleHeader}>
                  <Text style={styles.sender}>{message.local ? "SİZ / " + settings.alias : message.senderName}</Text>
                  <Text style={styles.timestamp}>{timeLabel(message.timestampMs)}</Text>
                </View>
                <Text style={styles.messageText}>{message.text}</Text>
                {message.location ? (
                  <View style={styles.locationMessage}>
                    <View style={styles.locationCoords}><Ionicons name="navigate" size={14} color={Vox.cyan} /><Text style={styles.coordinateText}>{formatCoordinates(message.location.latitude, message.location.longitude)}</Text></View>
                    <Text style={styles.locationAccuracy}>Doğruluk ±{message.location.accuracyM == null ? "—" : `${Math.round(message.location.accuracyM)} m`}{message.location.altitudeM == null ? "" : ` · ${Math.round(message.location.altitudeM)} m rakım`}</Text>
                    <View style={styles.locationActions}>
                      <Pressable onPress={() => void copyLocation(message.location)} style={styles.smallAction}><Ionicons name="copy-outline" size={13} color={Vox.cyan} /><Text style={styles.smallActionText}>Kopyala</Text></Pressable>
                      <Pressable onPress={() => void openLocation(message.location!)} style={styles.smallAction}><Ionicons name="map-outline" size={13} color={Vox.cyan} /><Text style={styles.smallActionText}>Haritada aç</Text></Pressable>
                    </View>
                  </View>
                ) : null}
              </View>
            </View>
          ))}
        </ScrollView>

        <View style={styles.composerPanel}>
          <View style={styles.composerHeader}><Eyebrow>KISA MESAJ</Eyebrow><Text style={styles.counter}>{draft.length}/180</Text></View>
          <View style={styles.composerRow}>
            <TextInput
              accessibilityLabel="Mesaj metni"
              value={draft}
              onChangeText={(value) => setDraft(value.slice(0, 180))}
              placeholder="İstasyonlara mesaj yaz…"
              placeholderTextColor={Vox.dim}
              multiline
              maxLength={180}
              editable={connected}
              returnKeyType="send"
              blurOnSubmit
              onSubmitEditing={submit}
              style={styles.input}
            />
            <Pressable accessibilityRole="button" accessibilityLabel="Mesajı gönder" onPress={submit} disabled={!connected || !draft.trim()} style={[styles.sendButton, (!connected || !draft.trim()) && styles.sendDisabled]}>
              <Ionicons name="arrow-up" size={21} color={Vox.background} />
            </Pressable>
          </View>
          <Text style={styles.composerFoot}>En çok 180 karakter · Kanal anahtarı mesaj bütünlüğünü doğrular, metni şifrelemez.</Text>
        </View>
      </KeyboardAvoidingView>
      <Toast message={toast} onDismiss={dismissToast} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { gap: 12 },
  connectionLine: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  channelText: { color: Vox.muted, fontSize: 10, fontWeight: "900", letterSpacing: 1.2 },
  demoNote: { flexDirection: "row", gap: 7, alignItems: "center", borderRadius: 10, padding: 9, borderWidth: 1, borderColor: "#F4B85B55", backgroundColor: "#F4B85B0C" },
  demoText: { color: Vox.amber, fontSize: 10, fontWeight: "600" },
  body: { flex: 1, minHeight: 180, gap: 10 },
  messageList: { flex: 1 },
  messageContent: { paddingVertical: 8, gap: 12 },
  emptyContent: { flexGrow: 1, justifyContent: "center" },
  emptyState: { alignItems: "center", paddingHorizontal: 24, gap: 10 },
  emptyIcon: { width: 58, height: 58, borderRadius: 20, backgroundColor: Vox.surface, borderWidth: 1, borderColor: Vox.border, alignItems: "center", justifyContent: "center", marginBottom: 4 },
  emptyTitle: { color: Vox.text, fontSize: 18, fontWeight: "800" },
  emptyText: { color: Vox.muted, fontSize: 12, lineHeight: 18, textAlign: "center" },
  messageRow: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  messageRowLocal: { flexDirection: "row-reverse" },
  avatar: { width: 29, height: 29, borderRadius: 11, backgroundColor: Vox.raised, borderWidth: 1, borderColor: Vox.border, alignItems: "center", justifyContent: "center" },
  avatarLocal: { backgroundColor: `${Vox.cyan}22`, borderColor: `${Vox.cyan}55` },
  avatarText: { color: Vox.text, fontSize: 10, fontWeight: "900" },
  bubble: { maxWidth: "85%", minWidth: 100, backgroundColor: Vox.surface, borderRadius: 15, borderBottomLeftRadius: 4, borderWidth: 1, borderColor: Vox.border, padding: 11, gap: 6 },
  bubbleLocal: { backgroundColor: "#102729", borderColor: "#37E6D044", borderBottomLeftRadius: 15, borderBottomRightRadius: 4 },
  bubbleHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10 },
  sender: { color: Vox.cyan, fontSize: 9, fontWeight: "900", letterSpacing: 0.4, flex: 1 },
  timestamp: { color: Vox.dim, fontSize: 9, fontVariant: ["tabular-nums"] },
  messageText: { color: Vox.text, fontSize: 13, lineHeight: 18 },
  locationMessage: { borderTopColor: Vox.border, borderTopWidth: 1, marginTop: 3, paddingTop: 8, gap: 4 },
  locationCoords: { flexDirection: "row", alignItems: "center", gap: 6 },
  coordinateText: { color: Vox.cyan, fontSize: 13, fontWeight: "800", fontVariant: ["tabular-nums"] },
  locationAccuracy: { color: Vox.muted, fontSize: 9 },
  locationActions: { flexDirection: "row", gap: 14, marginTop: 4 },
  smallAction: { flexDirection: "row", alignItems: "center", gap: 5 },
  smallActionText: { color: Vox.cyan, fontSize: 10, fontWeight: "700" },
  composerPanel: { backgroundColor: Vox.surface, borderColor: Vox.border, borderWidth: 1, borderRadius: 16, padding: 11, gap: 8 },
  composerHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  counter: { color: Vox.dim, fontSize: 9, fontWeight: "800", fontVariant: ["tabular-nums"] },
  composerRow: { minHeight: 46, flexDirection: "row", alignItems: "flex-end", gap: 8 },
  input: { flex: 1, maxHeight: 94, minHeight: 44, color: Vox.text, fontSize: 13, lineHeight: 18, paddingHorizontal: 12, paddingVertical: 12, borderRadius: 12, backgroundColor: Vox.background, borderColor: Vox.border, borderWidth: 1 },
  sendButton: { width: 44, height: 44, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: Vox.cyan },
  sendDisabled: { opacity: 0.35 },
  composerFoot: { color: Vox.dim, fontSize: 9, lineHeight: 13 },
});
