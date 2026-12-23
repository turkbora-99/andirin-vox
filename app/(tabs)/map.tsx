import { useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { TerrainMap } from "@/components/vox/TerrainMap";
import { FieldTopBar } from "@/components/vox/field-chrome";
import { Toast } from "@/components/vox/ui";
import { useRadio, type SharedLocation } from "@/lib/radio-context";

export default function MapScreen() {
  const insets = useSafeAreaInsets();
  const {
    settings,
    connected,
    connectionMode,
    pttState,
    messages,
    currentLocation,
    shareCurrentLocation,
    copyLocation,
    openLocation,
    toast,
    dismissToast,
    showToast,
  } = useRadio();
  const [selectedLocation, setSelectedLocation] = useState<SharedLocation | null>(null);
  const [selectedName, setSelectedName] = useState<string | null>(null);

  const sharedLocations = useMemo(
    () => messages.flatMap((message) => message.location ? [{ id: message.id, name: message.senderName, location: message.location }] : []),
    [messages],
  );

  const requestLocation = async () => {
    const location = await shareCurrentLocation();
    if (!location) return;
    setSelectedLocation(null);
    setSelectedName(null);
  };

  const selectSharedLocation = (location: SharedLocation, name: string) => {
    setSelectedLocation(location);
    setSelectedName(name);
    showToast(`${name} konumu haritada seçildi.`);
  };

  return (
    <View style={styles.screen}>
      <View style={[styles.topBarWrap, { paddingTop: Math.max(insets.top, 6) }]}>
        <FieldTopBar
          callSign={settings.stationId}
          channel={settings.channel}
          connected={connected}
          mode={connectionMode}
          state={pttState}
          infoTitle="SAHA HARİTASI"
          infoItems={[
            "Harita yalnızca çevrimiçi OpenTopoMap karolarını yükler.",
            "OFFLINE: karolar indirilmiş değildir; çevrimdışı çalışma garantisi yoktur.",
            "Konum yalnızca konum düğmesine dokununca istenir; arka plan takibi yapılmaz.",
            "Paylaşılan işaretler, alınan mesajlardaki gerçek konum koordinatlarından oluşturulur.",
          ]}
        />
      </View>
      <TerrainMap
        marker={currentLocation}
        sharedLocations={sharedLocations}
        selectedLocation={selectedLocation}
        selectedName={selectedName}
        onSelectLocation={selectSharedLocation}
        onRequestLocation={requestLocation}
        onCopyLocation={(location) => void copyLocation(location)}
        onOpenLocation={(location) => void openLocation(location)}
      />
      <Toast message={toast} onDismiss={dismissToast} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, width: "100%", maxWidth: 520, alignSelf: "center", backgroundColor: "#071018", paddingTop: 0 },
  topBarWrap: { paddingHorizontal: 10, paddingBottom: 6 },
});
