import { useEffect, useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { TerrainMap } from "@/components/vox/TerrainMap";
import { FieldTopBar } from "@/components/vox/field-chrome";
import { Toast } from "@/components/vox/ui";
import { useRadio, type SharedLocation } from "@/lib/radio-context";
import { isFreshLiveLocation } from "@/lib/live-location";

export default function MapScreen() {
  const insets = useSafeAreaInsets();
  const {
    settings,
    connected,
    connectionMode,
    pttState,
    messages,
    stations,
    liveLocations,
    locationSharing,
    locationSharingPending,
    currentLocation,
    shareCurrentLocation,
    startLiveLocation,
    stopLiveLocation,
    copyLocation,
    openLocation,
    toast,
    dismissToast,
    showToast,
  } = useRadio();
  const [selectedLocationId, setSelectedLocationId] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  const activeStationIds = useMemo(() => new Set(stations.map((station) => station.senderId)), [stations]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);

  const sharedLocations = useMemo(
    () => [
      ...messages.flatMap((message) => message.location ? [{ id: message.id, name: message.senderName, location: message.location }] : []),
      ...Object.values(liveLocations)
        .filter((location) => activeStationIds.has(location.senderId) && (now === 0 || isFreshLiveLocation(location, now)))
        .map((location) => ({
          id: `live-${location.senderId}`,
          name: location.senderId,
          location,
          isLive: true,
          receivedAtMs: location.receivedAtMs,
        })),
    ],
    [messages, liveLocations, activeStationIds, now],
  );
  const selectedPin = sharedLocations.find((pin) => pin.id === selectedLocationId) ?? null;

  const requestLocation = async () => {
    const location = await shareCurrentLocation();
    if (location) setSelectedLocationId(null);
  };

  const selectSharedLocation = (_location: SharedLocation, name: string, pinId: string) => {
    setSelectedLocationId(pinId);
    showToast(`${name} konumu haritada seçildi.`);
  };

  return (
    <View style={styles.screen}>
      <View style={[styles.topBarWrap, { paddingTop: Math.max(insets.top, 6) }]}>
        <FieldTopBar
          callSign={settings.stationId}
          channel={settings.channel}
          connected={connectionMode === "native" ? connected && stations.length > 0 : connected}
          mode={connectionMode}
          state={pttState}
          infoTitle="SAHA HARİTASI"
          infoItems={[
            "Harita yalnızca çevrimiçi OpenTopoMap karolarını yükler.",
            "OFFLINE: karolar indirilmiş değildir; çevrimdışı çalışma garantisi yoktur.",
            "Tek seferlik konum ve canlı paylaşım ayrıdır. Canlı paylaşım yalnız siz başlatınca açılır ve haritadaki düğmeyle durdurulur.",
            "Canlı konum için kullanım sırasında izin gerekir; arka plan konum izni istenmez. Android paylaşım sürerken görünür devam eden servis bildirimi gösterir.",
            "Canlı pinler yalnız HMAC doğrulanmış aktif eşlerden gelir; eş etkinliği kaybolunca kaldırılır. Güncellemeler mesaj/unread oluşturmaz.",
          ]}
        />
      </View>
      <TerrainMap
        marker={currentLocation}
        sharedLocations={sharedLocations}
        selectedLocation={selectedPin?.location ?? null}
        selectedName={selectedPin?.name ?? null}
        liveLocationSharing={locationSharing}
        liveLocationPending={locationSharingPending}
        onSelectLocation={selectSharedLocation}
        onRequestLocation={() => void requestLocation()}
        onToggleLiveLocation={() => locationSharing ? stopLiveLocation() : void startLiveLocation()}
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
