import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { Eyebrow, Panel, PrimaryButton, Screen, ScreenTitle, Toast } from "@/components/vox/ui";
import { Vox } from "@/constants/vox-theme";
import { isValidMulticastAddress, useRadio } from "@/lib/radio-context";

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
        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={Vox.dim}
          keyboardType={keyboardType}
          secureTextEntry={secureTextEntry}
          autoCapitalize={autoCapitalize}
          autoCorrect={false}
          editable={editable}
          style={styles.input}
        />
        {right}
      </View>
    </View>
  );
}

export default function SettingsScreen() {
  const radio = useRadio();
  const { settings, channelSecret } = radio;
  const formKey = JSON.stringify([settings.alias, settings.stationId, settings.group, settings.port, settings.channel, channelSecret]);
  return <SettingsForm key={formKey} radio={radio} />;
}

function SettingsForm({ radio }: { radio: ReturnType<typeof useRadio> }) {
  const { settings, channelSecret, saveSettings, connected, nativeAvailable, connectionMode, connect, disconnect, toast, dismissToast, showToast } = radio;
  const [alias, setAlias] = useState(settings.alias);
  const [stationId, setStationId] = useState(settings.stationId);
  const [group, setGroup] = useState(settings.group);
  const [port, setPort] = useState(String(settings.port));
  const [channel, setChannel] = useState(settings.channel);
  const [secret, setSecret] = useState(channelSecret);
  const [showSecret, setShowSecret] = useState(false);
  const [saving, setSaving] = useState(false);

  const groupValid = isValidMulticastAddress(group);
  const locked = connected;
  const handleSave = async () => {
    if (connected) { showToast("Önce oturumu kapatıp ağ ayarlarını değiştirin."); return; }
    setSaving(true);
    try {
      const next = { alias, stationId, group, port: Number(port), channel };
      await saveSettings(next, secret);
    } finally { setSaving(false); }
  };

  return (
    <Screen>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
          <ScreenTitle title="Ayarlar" subtitle="İstasyon kimliği · LAN · kanal güvenliği" icon="options-outline" />

          <View style={styles.runtimeBanner}>
            <View style={[styles.runtimeDot, nativeAvailable && styles.runtimeDotOn]} />
            <View style={{ flex: 1 }}>
              <Text style={styles.runtimeTitle}>{nativeAvailable ? "Android yerel modül bulundu" : "Önizleme ortamı"}</Text>
              <Text style={styles.runtimeSub}>{nativeAvailable ? "Özel native build gerekir; bu cihazda bağlantı için izinler istenir." : "Web/Expo Go gerçek UDP, mikrofon PTT veya background servis sunmaz."}</Text>
            </View>
            <Text style={styles.runtimeTag}>{connectionMode === "native" ? "NATIVE" : connectionMode === "demo" ? "DEMO" : "STANDBY"}</Text>
          </View>

          <Panel style={styles.panel}>
            <View style={styles.panelHeader}><View><Eyebrow>İSTASYON PROFİLİ</Eyebrow><Text style={styles.panelTitle}>Çağrı kimliği</Text></View><Ionicons name="person-circle-outline" size={24} color={Vox.cyan} /></View>
            <Field label="İSTASYON ADI" value={alias} onChangeText={setAlias} placeholder="Andırın İstasyonu" editable={!locked} autoCapitalize="words" />
            <Field label="İSTASYON ID" value={stationId} onChangeText={setStationId} placeholder="AV-XXXXX" editable={!locked} autoCapitalize="characters" />
            <Text style={styles.helper}>Ad ve kimlik, yerel paketlerde görünür. Kişisel/hassas bilgi kullanmayın.</Text>
          </Panel>

          <Panel style={styles.panel}>
            <View style={styles.panelHeader}><View><Eyebrow>AĞ TAŞIMASI</Eyebrow><Text style={styles.panelTitle}>LAN / UDP multicast</Text></View><Ionicons name="git-network-outline" size={22} color={Vox.cyan} /></View>
            <Field label="MULTICAST GRUBU" value={group} onChangeText={setGroup} placeholder="239.255.42.1" editable={!locked} />
            {!groupValid ? <Text style={styles.validation}>IPv4 multicast grubu 224.0.0.0–239.255.255.255 olmalı.</Text> : null}
            <Field label="UDP PORTU" value={port} onChangeText={(value) => setPort(value.replace(/[^0-9]/g, "").slice(0, 5))} placeholder="42190" keyboardType="numeric" editable={!locked} />
            <View style={styles.fieldWrap}>
              <Text style={styles.fieldLabel}>KANAL NUMARASI</Text>
              <View style={styles.channels}>{[1, 2, 3, 4, 5, 6, 7, 8].map((item) => (
                <Pressable key={item} disabled={locked} onPress={() => setChannel(item)} style={[styles.channelChip, channel === item && styles.channelChipSelected, locked && { opacity: 0.5 }]}>
                  <Text style={[styles.channelChipText, channel === item && styles.channelChipTextSelected]}>{String(item).padStart(2, "0")}</Text>
                </Pressable>
              ))}</View>
            </View>
            <View style={styles.networkNotice}><Ionicons name="wifi-outline" size={16} color={Vox.amber} /><Text style={styles.noticeText}>Tüm istasyonlarda grup, port ve kanal aynı olmalı. Erişim noktası istemci yalıtımı (AP isolation) çoklu yayını engelleyebilir. Multicast çalışmazsa ağ yöneticisi onayıyla broadcast/relay gerekir.</Text></View>
          </Panel>

          <Panel style={styles.panel}>
            <View style={styles.panelHeader}><View><Eyebrow>PAKET DOĞRULAMA</Eyebrow><Text style={styles.panelTitle}>Ortak HMAC anahtarı</Text></View><Ionicons name="shield-checkmark-outline" size={22} color={Vox.lime} /></View>
            <Field
              label="KANAL ANAHTARI / EN AZ 32 UTF-8 BAYT"
              value={secret}
              onChangeText={setSecret}
              placeholder="Tüm izinli istasyonlarda aynı gizli değer"
              secureTextEntry={!showSecret}
              editable={!locked}
              right={<Pressable accessibilityRole="button" accessibilityLabel={showSecret ? "Anahtarı gizle" : "Anahtarı göster"} onPress={() => setShowSecret((shown) => !shown)} style={styles.eyeButton}><Ionicons name={showSecret ? "eye-off-outline" : "eye-outline"} size={18} color={Vox.muted} /></Pressable>}
            />
            <View style={styles.securityNotice}><Ionicons name="lock-closed-outline" size={16} color={Vox.cyan} /><Text style={styles.securityText}>Anahtar Android Keystore destekli SecureStore’da tutulur ve tüm eş istasyonlarda eşleşmelidir. HMAC paket bütünlüğünü/doğruluğunu sağlar; ses ve metin içeriğini şifrelemez. Bu prototipte anahtar rotasyonu yoktur.</Text></View>
            <Text style={styles.helper}>Anahtar boşsa gerçek Android oturumu başlatılmaz. Önizleme anahtarı Web’de yalnızca bellekte tutulur.</Text>
          </Panel>

          <PrimaryButton title={saving ? "KAYDEDİLİYOR…" : "AYARLARI GÜVENLİ KAYDET"} onPress={() => void handleSave()} icon="save-outline" loading={saving} disabled={locked} />
          <Pressable accessibilityRole="button" onPress={() => void (connected ? disconnect() : connect())} style={[styles.sessionButton, connected && styles.sessionButtonOn]}>
            <Ionicons name={connected ? "power" : "radio-outline"} size={17} color={connected ? Vox.coral : Vox.cyan} />
            <Text style={[styles.sessionButtonText, connected && { color: Vox.coral }]}>{connected ? "RADYO OTURUMUNU KAPAT" : nativeAvailable ? "RADYO OTURUMUNU BAŞLAT" : "YEREL ÖNİZLEMEYİ BAŞLAT"}</Text>
          </Pressable>

          <Panel style={styles.fieldChecklist}>
            <Eyebrow>SAHA ÖNCESİ</Eyebrow>
            <ChecklistItem text="En az iki Android istasyonuna aynı yapılandırmayı girin." />
            <ChecklistItem text="Telefonlar aynı Wi‑Fi/hotspot’ta, AP isolation kapalı olmalı." />
            <ChecklistItem text="Pil optimizasyonu/arka plan kısıtları cihaz üreticisine göre kontrol edilmeli." />
            <ChecklistItem text="Özel PTT tuşu cihaz modelinde ayrıca doğrulanmalı." />
            <ChecklistItem text="Harita karoları internet ister; çevrimdışı harita garantisi yoktur." />
          </Panel>
          <Text style={styles.buildFoot}>Andırın VOX · prototip / Android SDK ve saha cihazı testleri tamamlanmadan kritik iletişim için kullanmayın.</Text>
        </ScrollView>
      </KeyboardAvoidingView>
      <Toast message={toast} onDismiss={dismissToast} />
    </Screen>
  );
}

function ChecklistItem({ text }: { text: string }) {
  return <View style={styles.checkRow}><Ionicons name="checkmark-circle-outline" size={15} color={Vox.green} /><Text style={styles.checkText}>{text}</Text></View>;
}

const styles = StyleSheet.create({
  scrollContent: { gap: 13, paddingBottom: 24 },
  runtimeBanner: { minHeight: 64, padding: 12, flexDirection: "row", alignItems: "center", gap: 9, borderRadius: 14, borderWidth: 1, borderColor: Vox.border, backgroundColor: Vox.surface },
  runtimeDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: Vox.amber },
  runtimeDotOn: { backgroundColor: Vox.green },
  runtimeTitle: { color: Vox.text, fontSize: 12, fontWeight: "800" },
  runtimeSub: { color: Vox.muted, fontSize: 10, lineHeight: 14, marginTop: 3 },
  runtimeTag: { color: Vox.cyan, fontSize: 8, fontWeight: "900", letterSpacing: 0.9 },
  panel: { gap: 13 },
  panelHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 1 },
  panelTitle: { color: Vox.text, fontSize: 16, fontWeight: "800", marginTop: 5 },
  fieldWrap: { gap: 6 },
  fieldLabel: { color: Vox.muted, fontSize: 9, fontWeight: "900", letterSpacing: 1 },
  inputShell: { minHeight: 46, flexDirection: "row", alignItems: "center", borderRadius: 12, borderWidth: 1, borderColor: Vox.border, backgroundColor: Vox.background },
  input: { flex: 1, minHeight: 44, color: Vox.text, paddingHorizontal: 12, fontSize: 13, fontVariant: ["tabular-nums"] },
  eyeButton: { minWidth: 42, height: 44, alignItems: "center", justifyContent: "center" },
  helper: { color: Vox.dim, fontSize: 9, lineHeight: 13, marginTop: -6 },
  validation: { color: Vox.coral, fontSize: 10, fontWeight: "700", marginTop: -7 },
  channels: { flexDirection: "row", gap: 7, flexWrap: "wrap" },
  channelChip: { width: 39, height: 38, borderRadius: 11, borderColor: Vox.border, borderWidth: 1, backgroundColor: Vox.background, alignItems: "center", justifyContent: "center" },
  channelChipSelected: { borderColor: Vox.cyan, backgroundColor: `${Vox.cyan}18` },
  channelChipText: { color: Vox.muted, fontSize: 11, fontWeight: "800" },
  channelChipTextSelected: { color: Vox.cyan },
  networkNotice: { flexDirection: "row", alignItems: "flex-start", gap: 8, padding: 10, borderRadius: 11, backgroundColor: "#F4B85B0D", borderColor: "#F4B85B44", borderWidth: 1 },
  noticeText: { color: Vox.amber, fontSize: 10, lineHeight: 14, fontWeight: "600", flex: 1 },
  securityNotice: { flexDirection: "row", alignItems: "flex-start", gap: 8, padding: 10, borderRadius: 11, backgroundColor: "#37E6D00A", borderColor: "#37E6D033", borderWidth: 1 },
  securityText: { color: Vox.muted, fontSize: 10, lineHeight: 14, fontWeight: "600", flex: 1 },
  sessionButton: { minHeight: 48, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderRadius: 13, borderWidth: 1, borderColor: Vox.border, backgroundColor: Vox.surface },
  sessionButtonOn: { borderColor: "#FF6B6355", backgroundColor: "#FF6B630D" },
  sessionButtonText: { color: Vox.cyan, fontSize: 11, fontWeight: "900", letterSpacing: 0.65 },
  fieldChecklist: { gap: 10 },
  checkRow: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  checkText: { color: Vox.muted, fontSize: 10, lineHeight: 14, flex: 1 },
  buildFoot: { textAlign: "center", color: Vox.dim, fontSize: 9, lineHeight: 13, paddingHorizontal: 10 },
});
