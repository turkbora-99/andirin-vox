import { Ionicons } from "@expo/vector-icons";
import { ScrollView, StyleSheet, Text, View } from "react-native";

import { TerrainMap, ANDIRIN_CENTER } from "@/components/vox/TerrainMap";
import { Eyebrow, OutlineButton, Panel, PrimaryButton, Screen, ScreenTitle, Toast } from "@/components/vox/ui";
import { Vox } from "@/constants/vox-theme";
import { formatCoordinates, useRadio } from "@/lib/radio-context";

export default function MapScreen() {
  const { currentLocation, shareCurrentLocation, copyLocation, openLocation, connectionMode, toast, dismissToast } = useRadio();
  const centerCoordinate = currentLocation ? formatCoordinates(currentLocation.latitude, currentLocation.longitude) : formatCoordinates(ANDIRIN_CENTER.latitude, ANDIRIN_CENTER.longitude);

  return (
    <Screen>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>
        <ScreenTitle title="Arazi haritası" subtitle="Topoğrafya · eş yükselti · gölgelendirme" icon="navigate-outline" />

        <View style={styles.contextRow}>
          <View style={styles.contextIcon}><Ionicons name="earth-outline" size={18} color={Vox.cyan} /></View>
          <Text style={styles.contextText}>Andırın merkezinden başlar. Harita karoları internet ister; yerel telsiz ve GPS bundan bağımsızdır.</Text>
        </View>

        <TerrainMap marker={currentLocation} />

        <View style={styles.attribution}>
          <Text style={styles.attributionText}>Harita verileri: © OpenStreetMap katkıcıları ve SRTM · Harita stili: © OpenTopoMap (CC BY-SA 3.0)</Text>
        </View>

        <View style={styles.layerLegend}>
          <View style={styles.legendChip}><View style={[styles.legendSwatch, { backgroundColor: "#98A985" }]} /><Text style={styles.legendText}>YERYÜZÜ</Text></View>
          <View style={styles.legendChip}><View style={[styles.legendSwatch, { backgroundColor: "#E3CB86" }]} /><Text style={styles.legendText}>EŞ YÜKSELTİ</Text></View>
          <View style={styles.legendChip}><View style={[styles.legendSwatch, { backgroundColor: Vox.cyan }]} /><Text style={styles.legendText}>PAYLAŞILAN KONUM</Text></View>
        </View>

        <Panel style={styles.locationPanel}>
          <View style={styles.locationTop}>
            <View style={{ flex: 1 }}>
              <Eyebrow>KONUM / PAYLAŞIM İSTEĞE BAĞLI</Eyebrow>
              <Text style={styles.locationTitle}>{currentLocation ? "Son paylaşılan konum" : "Henüz konum alınmadı"}</Text>
              <Text style={styles.locationCoordinate}>{currentLocation ? formatCoordinates(currentLocation.latitude, currentLocation.longitude) : centerCoordinate}</Text>
              {currentLocation ? <Text style={styles.locationDetail}>GPS doğruluğu ±{currentLocation.accuracyM == null ? "—" : `${Math.round(currentLocation.accuracyM)} m`} · rakım {currentLocation.altitudeM == null ? "—" : `${Math.round(currentLocation.altitudeM)} m`}</Text> : <Text style={styles.locationDetail}>Harita merkezi: Andırın · cihaz konumu arka planda izlenmez.</Text>}
            </View>
            <View style={styles.locationIcon}><Ionicons name={currentLocation ? "navigate" : "locate-outline"} size={21} color={Vox.cyan} /></View>
          </View>
          <PrimaryButton title="KONUMUMU AL / PAYLAŞ" onPress={() => void shareCurrentLocation()} icon="paper-plane-outline" />
          <View style={styles.locationActions}>
            <OutlineButton title="KOORDİNATI KOPYALA" onPress={() => void copyLocation()} icon="copy-outline" style={{ flex: 1 }} disabled={!currentLocation} />
            <OutlineButton title="HARİTADA AÇ" onPress={() => currentLocation && void openLocation(currentLocation)} icon="open-outline" style={{ flex: 1 }} disabled={!currentLocation} />
          </View>
        </Panel>

        {connectionMode === "demo" ? (
          <View style={styles.previewNotice}><Ionicons name="information-circle-outline" size={16} color={Vox.amber} /><Text style={styles.previewText}>Konum bu önizlemede yalnızca ekranda gösterilir; UDP ağına iletilmez. Gerçek paylaşım için özel Android derlemesi gerekir.</Text></View>
        ) : null}
        <Text style={styles.privacyNote}>Konum yalnızca bu düğmeye dokunduğunuzda okunur ve oturum açıksa paylaşılır. Başka bir uygulamaya gönderilen koordinatı ayrıca doğrulayın.</Text>
      </ScrollView>
      <Toast message={toast} onDismiss={dismissToast} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  scrollContent: { gap: 13, paddingBottom: 22 },
  contextRow: { minHeight: 48, flexDirection: "row", gap: 10, alignItems: "center", backgroundColor: Vox.surface, borderColor: Vox.border, borderWidth: 1, borderRadius: 13, padding: 10 },
  contextIcon: { width: 31, height: 31, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: Vox.raised },
  contextText: { flex: 1, color: Vox.muted, fontSize: 11, lineHeight: 15, fontWeight: "600" },
  attribution: { paddingHorizontal: 2, marginTop: -7 },
  attributionText: { color: Vox.dim, fontSize: 8, lineHeight: 12 },
  layerLegend: { flexDirection: "row", gap: 7, flexWrap: "wrap" },
  legendChip: { flexDirection: "row", alignItems: "center", gap: 6, borderRadius: 999, paddingVertical: 6, paddingHorizontal: 9, borderColor: Vox.border, borderWidth: 1, backgroundColor: Vox.surface },
  legendSwatch: { width: 7, height: 7, borderRadius: 4 },
  legendText: { color: Vox.muted, fontSize: 8, fontWeight: "800", letterSpacing: 0.5 },
  locationPanel: { gap: 12 },
  locationTop: { flexDirection: "row", alignItems: "center", gap: 10 },
  locationTitle: { color: Vox.text, fontWeight: "800", fontSize: 14, marginTop: 6 },
  locationCoordinate: { color: Vox.cyan, fontWeight: "800", fontSize: 15, marginTop: 6, fontVariant: ["tabular-nums"] },
  locationDetail: { color: Vox.muted, fontSize: 10, lineHeight: 14, marginTop: 4 },
  locationIcon: { width: 43, height: 43, borderRadius: 13, backgroundColor: Vox.raised, alignItems: "center", justifyContent: "center", borderColor: Vox.border, borderWidth: 1 },
  locationActions: { flexDirection: "row", gap: 8 },
  previewNotice: { flexDirection: "row", alignItems: "flex-start", gap: 8, borderRadius: 12, padding: 11, borderWidth: 1, borderColor: "#F4B85B55", backgroundColor: "#F4B85B0D" },
  previewText: { color: Vox.amber, fontSize: 10, lineHeight: 14, fontWeight: "600", flex: 1 },
  privacyNote: { color: Vox.dim, fontSize: 10, lineHeight: 14, paddingHorizontal: 2 },
});
