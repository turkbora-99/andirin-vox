import { Ionicons } from "@expo/vector-icons";
import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";

import { Vox } from "@/constants/vox-theme";
import type { StationTelemetry } from "@/lib/radio-context";
import type { VoxRadioStatus, WifiStatus } from "@/modules/vox-radio/src/VoxRadio.types";
import { Panel } from "@/components/vox/ui";

type Props = {
  stations: StationTelemetry[];
  connected: boolean;
  localReady: boolean;
  connectionMode: "disconnected" | "native" | "demo";
  networkMode: "LAN" | "WAN" | "HYBRID";
  wifiStatus: WifiStatus | null;
  connectionStatus: VoxRadioStatus | null;
  compact?: boolean;
};

function formatLastSeen(timestamp: number, now: number) {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "—";
  const seconds = Math.floor(Math.max(0, now - timestamp) / 1_000);
  if (seconds < 2) return "şimdi";
  if (seconds < 60) return `${seconds} sn önce`;
  return `${Math.floor(seconds / 60)} dk önce`;
}

function getNetworkLabel(status: WifiStatus | null) {
  if (!status) return "AĞ DURUMU BİLİNMİYOR";
  if (!status.internetValidated) return "İNTERNET BAĞLANTISI YOK";
  if (status.networkType === "MOBILE") return `MOBİL VERİ · İNTERNET DOĞRULANDI${status.metered ? " · ÜCRETLİ VERİ OLABİLİR" : ""}`;
  if (status.networkType === "WIFI") return "WI‑FI · İNTERNET DOĞRULANDI";
  if (status.networkType === "VPN") return "VPN · İNTERNET DOĞRULANDI";
  if (status.networkType === "ETHERNET") return "ETHERNET · İNTERNET DOĞRULANDI";
  return "İNTERNET DOĞRULANDI";
}

function getSessionLabel({ connected, localReady, connectionMode, networkMode, wifiStatus, stations, connectionStatus }: Props) {
  if (connectionMode === "demo") return "Önizleme · gerçek LAN eşleri gösterilmez.";
  if (connectionMode !== "native" || !connected) {
    return wifiStatus?.internetValidated
      ? "İnternet hazır; radyo oturumu kapalı."
      : "İnternet doğrulanmadı; çevrimiçi eş aranamaz.";
  }
  if (!localReady) {
    if (connectionStatus?.state === "ERROR") return connectionStatus.detail;
    if (connectionStatus?.phase && connectionStatus.phase !== "READY") return connectionStatus.networkDetail || connectionStatus.detail;
    if (networkMode === "LAN") return "LAN taşıması bekleniyor; internet rölesi kullanılmıyor.";
    return wifiStatus?.internetValidated ? "WAN yeniden bağlanıyor veya doğrulanmış eş bekliyor." : "İnternet bağlantısı yok; ağ geri gelince yeniden bağlanmayı dener.";
  }
  if (stations.length === 0) return networkMode === "LAN" ? "LAN taşıması hazır; HMAC doğrulanmış eş bekleniyor." : networkMode === "HYBRID" ? "Hibrit taşıma hazır; doğrulanmış eş bekleniyor." : "İnternet rölesi hazır; HMAC doğrulanmış eş bekleniyor.";
  return "Yalnız doğrulanmış ve güncel heartbeat veren eşler listelenir.";
}

export function ActiveStations(props: Props) {
  const { stations, compact = false } = props;
  const [now, setNow] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 2_000);
    return () => clearInterval(timer);
  }, []);

  return (
    <Panel style={styles.panel}>
      <View style={styles.header}>
        <View style={styles.headingCopy}>
          <Text style={styles.title}>Aktif cihazlar</Text>
          <Text style={styles.caption}>{getSessionLabel(props)}</Text>
        </View>
        <View style={[styles.countBadge, stations.length > 0 && styles.countBadgeActive]}>
          <Ionicons name="radio-outline" size={13} color={stations.length > 0 ? Vox.green : Vox.muted} />
          <Text style={[styles.countText, stations.length > 0 && styles.countTextActive]}>{stations.length}</Text>
        </View>
      </View>

      <View style={styles.networkRow}>
        <View style={[styles.networkDot, props.wifiStatus?.internetValidated ? styles.networkDotActive : styles.networkDotInactive]} />
        <Text style={[styles.networkText, props.wifiStatus?.internetValidated ? styles.networkTextActive : styles.networkTextInactive]}>
          {getNetworkLabel(props.wifiStatus)}
        </Text>
        <Text style={styles.separator}>·</Text>
        <Text style={styles.networkText}>{props.localReady ? "RADYO HAZIR" : "RADYO BEKLEMEDE"}</Text>
      </View>

      {stations.length === 0 ? (
        <View style={styles.empty}>
          <Ionicons name="scan-outline" size={15} color={Vox.dim} />
          <Text style={styles.emptyText}>{compact ? "Doğrulanmış aktif cihaz yok" : props.networkMode === "LAN" ? "LAN için aynı yerel ağ gerekir. WAN modunda aynı Wi‑Fi gerekmez; eşler internet rölesine bağlanır." : props.networkMode === "HYBRID" ? "Hibrit mod yerel multicast’i ve internet rölesini dener; aynı Wi‑Fi WAN yolu için şart değildir." : "WAN’da aynı Wi‑Fi gerekmez; iki istasyon aynı kanal/anahtarla internet rölesine katılmalıdır."}</Text>
        </View>
      ) : (
        <ScrollView
          style={[styles.list, compact && styles.compactList]}
          contentContainerStyle={styles.listContent}
          nestedScrollEnabled
          showsVerticalScrollIndicator={stations.length > (compact ? 3 : 5)}
        >
          {stations.map((station) => (
            <View key={station.senderId} style={styles.stationRow}>
              <View style={styles.stationDot} />
              <Text style={styles.stationId} numberOfLines={1}>{station.senderId}</Text>
              <Text style={styles.stationMetric}>{station.rttMs == null || !Number.isFinite(station.rttMs) ? "—" : `${Math.round(station.rttMs)} ms`}</Text>
              <Text style={styles.stationSeen}>{formatLastSeen(station.lastSeenMs, now)}</Text>
            </View>
          ))}
        </ScrollView>
      )}
    </Panel>
  );
}

const styles = StyleSheet.create({
  panel: { padding: 13, gap: 9 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  headingCopy: { flex: 1, minWidth: 0 },
  title: { color: Vox.text, fontSize: 14, fontWeight: "900" },
  caption: { color: Vox.muted, fontSize: 10, lineHeight: 14, marginTop: 3 },
  countBadge: { minWidth: 43, minHeight: 30, paddingHorizontal: 8, flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 5, borderRadius: 9, borderWidth: 1, borderColor: Vox.border, backgroundColor: Vox.raised },
  countBadgeActive: { borderColor: `${Vox.green}66`, backgroundColor: `${Vox.green}12` },
  countText: { color: Vox.muted, fontSize: 11, fontWeight: "900", fontVariant: ["tabular-nums"] },
  countTextActive: { color: Vox.green },
  networkRow: { minHeight: 20, flexDirection: "row", alignItems: "center", gap: 5 },
  networkDot: { width: 6, height: 6, borderRadius: 4 },
  networkDotActive: { backgroundColor: Vox.green },
  networkDotInactive: { backgroundColor: Vox.amber },
  networkText: { color: Vox.dim, fontSize: 7, fontWeight: "900", letterSpacing: 0.35 },
  networkTextActive: { color: Vox.green },
  networkTextInactive: { color: Vox.amber },
  separator: { color: Vox.dim, fontSize: 9 },
  empty: { minHeight: 37, flexDirection: "row", alignItems: "center", gap: 7, borderTopWidth: 1, borderTopColor: Vox.border },
  emptyText: { flex: 1, color: Vox.dim, fontSize: 10, lineHeight: 14 },
  list: { maxHeight: 205, borderTopWidth: 1, borderTopColor: Vox.border },
  compactList: { maxHeight: 132 },
  listContent: { paddingTop: 2 },
  stationRow: { minHeight: 36, flexDirection: "row", alignItems: "center", gap: 7, borderBottomWidth: 1, borderBottomColor: `${Vox.border}AA` },
  stationDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: Vox.green },
  stationId: { color: Vox.text, fontSize: 10, fontWeight: "800", flex: 1 },
  stationMetric: { color: Vox.cyan, fontSize: 9, fontWeight: "900", minWidth: 42, textAlign: "right", fontVariant: ["tabular-nums"] },
  stationSeen: { color: Vox.muted, fontSize: 8, minWidth: 51, textAlign: "right" },
});
