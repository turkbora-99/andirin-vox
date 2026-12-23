import { Ionicons } from "@expo/vector-icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Image, PanResponder, Pressable, StyleSheet, Text, View } from "react-native";

import { Vox } from "@/constants/vox-theme";
import { formatCoordinates, type SharedLocation } from "@/lib/radio-context";

export const ANDIRIN_CENTER = { latitude: 37.57639, longitude: 36.35056 };
const TILE_SIZE = 256;
const INITIAL_ZOOM = 12;
const MIN_ZOOM = 7;
const MAX_ZOOM = 17;
const TILE_HOSTS = ["a", "b", "c"];

type SharedLocationPin = { id: string; name: string; location: SharedLocation; isLive?: boolean; receivedAtMs?: number };

function liveAge(timestampMs: number | undefined, now: number) {
  if (!timestampMs || !Number.isFinite(timestampMs)) return "—";
  const seconds = Math.floor(Math.max(0, now - timestampMs) / 1_000);
  return seconds < 2 ? "şimdi" : `${seconds} sn`;
}

function project(latitude: number, longitude: number, zoom: number) {
  const scale = TILE_SIZE * 2 ** zoom;
  const lat = Math.max(-85.05112878, Math.min(85.05112878, latitude));
  const sin = Math.sin((lat * Math.PI) / 180);
  return {
    x: ((longitude + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale,
  };
}

function unproject(x: number, y: number, zoom: number) {
  const scale = TILE_SIZE * 2 ** zoom;
  const longitude = (x / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / scale;
  const latitude = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { latitude, longitude };
}

function wrap(value: number, modulus: number) {
  return ((value % modulus) + modulus) % modulus;
}

function routeBetween(from: SharedLocation, to: SharedLocation) {
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
  const lat1 = toRadians(from.latitude);
  const lat2 = toRadians(to.latitude);
  const deltaLat = lat2 - lat1;
  const deltaLon = toRadians(to.longitude - from.longitude);
  const a = Math.sin(deltaLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLon / 2) ** 2;
  const distanceM = 6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const y = Math.sin(deltaLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(deltaLon);
  const bearing = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  const directions = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  return { distanceM, bearing, direction: directions[Math.round(bearing / 45) % directions.length] };
}

function formatDistance(distanceM: number) {
  return distanceM < 1_000 ? `${Math.round(distanceM)} m` : `${(distanceM / 1_000).toFixed(1)} km`;
}

export function TerrainMap({
  marker,
  sharedLocations = [],
  selectedLocation = null,
  selectedName = null,
  liveLocationSharing = false,
  liveLocationPending = false,
  onCenter,
  onSelectLocation,
  onRequestLocation,
  onToggleLiveLocation,
  onCopyLocation,
  onOpenLocation,
}: {
  marker: SharedLocation | null;
  sharedLocations?: SharedLocationPin[];
  selectedLocation?: SharedLocation | null;
  selectedName?: string | null;
  liveLocationSharing?: boolean;
  liveLocationPending?: boolean;
  onCenter?: (center: { latitude: number; longitude: number }) => void;
  onSelectLocation?: (location: SharedLocation, name: string, pinId: string) => void;
  onRequestLocation?: () => void;
  onToggleLiveLocation?: () => void;
  onCopyLocation?: (location: SharedLocation) => void;
  onOpenLocation?: (location: SharedLocation) => void;
}) {
  const [center, setCenter] = useState(() => marker ? { latitude: marker.latitude, longitude: marker.longitude } : ANDIRIN_CENTER);
  const [zoom, setZoom] = useState(INITIAL_ZOOM);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [tilesUnavailable, setTilesUnavailable] = useState(false);
  const [now, setNow] = useState(0);
  const dragOrigin = useRef<{ x: number; y: number } | null>(null);
  const dragZoom = useRef(INITIAL_ZOOM);
  const viewRef = useRef({ center, zoom });
  useEffect(() => { viewRef.current = { center, zoom }; }, [center, zoom]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);
  const scaleTiles = 2 ** zoom;
  const centerWorld = project(center.latitude, center.longitude, zoom);
  const metersPerPixel = (156543.03392 * Math.cos((center.latitude * Math.PI) / 180)) / scaleTiles;
  const scaleMeters = Math.max(1, Math.round((metersPerPixel * 30) / 10) * 10);
  const scaleLabel = scaleMeters >= 1_000 ? `${(scaleMeters / 1_000).toFixed(scaleMeters < 10_000 ? 1 : 0)} km` : `${scaleMeters} m`;

  const tiles = useMemo(() => {
    if (!viewport.width || !viewport.height) return [];
    const firstX = Math.floor(centerWorld.x / TILE_SIZE) - Math.ceil(viewport.width / TILE_SIZE / 2) - 1;
    const lastX = Math.floor(centerWorld.x / TILE_SIZE) + Math.ceil(viewport.width / TILE_SIZE / 2) + 1;
    const firstY = Math.floor(centerWorld.y / TILE_SIZE) - Math.ceil(viewport.height / TILE_SIZE / 2) - 1;
    const lastY = Math.floor(centerWorld.y / TILE_SIZE) + Math.ceil(viewport.height / TILE_SIZE / 2) + 1;
    const result = [] as { key: string; uri: string; left: number; top: number }[];
    for (let rawY = firstY; rawY <= lastY; rawY++) {
      if (rawY < 0 || rawY >= scaleTiles) continue;
      for (let rawX = firstX; rawX <= lastX; rawX++) {
        const x = wrap(rawX, scaleTiles);
        const host = TILE_HOSTS[wrap(x + rawY, TILE_HOSTS.length)];
        result.push({
          key: `${zoom}/${rawX}/${rawY}`,
          uri: `https://${host}.tile.opentopomap.org/${zoom}/${x}/${rawY}.png`,
          left: rawX * TILE_SIZE - centerWorld.x + viewport.width / 2,
          top: rawY * TILE_SIZE - centerWorld.y + viewport.height / 2,
        });
      }
    }
    return result;
  }, [centerWorld.x, centerWorld.y, scaleTiles, viewport.height, viewport.width, zoom]);

  const onPanGrant = useCallback(() => {
    const current = viewRef.current;
    dragZoom.current = current.zoom;
    dragOrigin.current = project(current.center.latitude, current.center.longitude, current.zoom);
  }, []);
  const onPanMove = useCallback((_event: unknown, gesture: { dx: number; dy: number }) => {
    const origin = dragOrigin.current;
    if (!origin) return;
    setCenter(unproject(origin.x - gesture.dx, origin.y - gesture.dy, dragZoom.current));
  }, []);
  const onPanEnd = useCallback(() => { dragOrigin.current = null; }, []);
  // PanResponder retains these callbacks and invokes them only after a gesture event.
  // eslint-disable-next-line react-hooks/refs -- Refs are read by retained event callbacks, not during render.
  const panResponder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onMoveShouldSetPanResponder: (_event, gesture) => Math.abs(gesture.dx) > 5 || Math.abs(gesture.dy) > 5,
    onPanResponderGrant: onPanGrant,
    onPanResponderMove: onPanMove,
    onPanResponderRelease: onPanEnd,
    onPanResponderTerminate: onPanEnd,
  }), [onPanEnd, onPanGrant, onPanMove]);

  const toScreen = useCallback((location: Pick<SharedLocation, "latitude" | "longitude">) => {
    const position = project(location.latitude, location.longitude, zoom);
    return { x: viewport.width / 2 + position.x - centerWorld.x, y: viewport.height / 2 + position.y - centerWorld.y };
  }, [centerWorld.x, centerWorld.y, viewport.height, viewport.width, zoom]);
  const markerScreen = marker ? toScreen(marker) : null;
  const activeTarget: SharedLocation = selectedLocation ?? marker ?? {
    latitude: center.latitude,
    longitude: center.longitude,
    accuracyM: null,
    altitudeM: null,
    timestampMs: 0,
  };
  const route = marker && selectedLocation ? routeBetween(marker, selectedLocation) : null;
  const accuracyRadius = marker && marker.accuracyM != null
    ? Math.max(10, Math.min(150, marker.accuracyM / Math.max(0.1, metersPerPixel)))
    : 15;

  return (
    <View
      style={styles.map}
      onLayout={(event) => setViewport({ width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height })}
      {...panResponder.panHandlers}
    >
      {tiles.map((tile) => (
        <Image
          key={tile.key}
          source={{ uri: tile.uri }}
          style={[styles.tile, { left: tile.left, top: tile.top }]}
          resizeMode="stretch"
          onError={() => setTilesUnavailable(true)}
        />
      ))}

      {tilesUnavailable ? (
        <View pointerEvents="none" style={styles.tileError}>
          <Ionicons name="cloud-offline-outline" size={17} color={Vox.amber} />
          <Text style={styles.tileErrorText}>OpenTopoMap karoları yüklenemedi. Harita yalnızca çevrimiçi kullanılabilir.</Text>
        </View>
      ) : null}

      <View pointerEvents="none" style={styles.centerCrosshair}>
        <View style={styles.crosshairRing}><View style={styles.crosshairDot} /></View>
      </View>

      {markerScreen && markerScreen.x > -160 && markerScreen.x < viewport.width + 160 && markerScreen.y > -160 && markerScreen.y < viewport.height + 160 ? (
        <View pointerEvents="none" style={styles.markerLayer}>
          <View style={[styles.accuracyRing, { width: accuracyRadius * 2, height: accuracyRadius * 2, borderRadius: accuracyRadius, left: markerScreen.x - accuracyRadius, top: markerScreen.y - accuracyRadius }]} />
          <View style={[styles.currentMarker, { left: markerScreen.x - 15, top: markerScreen.y - 32 }]}>
            <View style={styles.currentMarkerHead}><Ionicons name="navigate" size={14} color={Vox.background} /></View>
          </View>
        </View>
      ) : null}

      {sharedLocations.map((pin) => {
        const point = toScreen(pin.location);
        if (point.x < -40 || point.x > viewport.width + 40 || point.y < -48 || point.y > viewport.height + 40) return null;
        return (
          <Pressable
            key={pin.id}
            accessibilityRole="button"
            accessibilityLabel={`${pin.isLive ? "Canlı " : ""}${pin.name} konumu, ${formatCoordinates(pin.location.latitude, pin.location.longitude)}${pin.isLive ? `, doğruluk ±${pin.location.accuracyM == null ? "bilinmiyor" : `${Math.round(pin.location.accuracyM)} metre`}, ${liveAge(pin.receivedAtMs, now)} önce güncellendi` : ""}`}
            onPress={() => onSelectLocation?.(pin.location, pin.name, pin.id)}
            style={[styles.sharedPin, { left: point.x - 12, top: point.y - 30 }]}
          >
            <View style={[styles.sharedPinHead, pin.isLive && styles.livePinHead]}><Ionicons name={pin.isLive ? "radio" : "location-sharp"} size={pin.isLive ? 15 : 19} color={Vox.background} /></View>
            <View style={[styles.pinLabel, pin.isLive && styles.livePinLabel]}>
              <Text numberOfLines={1} style={[styles.pinLabelText, pin.isLive && styles.livePinLabelText]}>{pin.isLive ? `CANLI · ${pin.name}` : pin.name}</Text>
              {pin.isLive ? <Text style={styles.livePinDetail}>±{pin.location.accuracyM == null ? "—" : `${Math.round(pin.location.accuracyM)} m`} · {liveAge(pin.receivedAtMs, now)}</Text> : null}
            </View>
          </Pressable>
        );
      })}

      <View style={styles.layerCapsule}>
        <Ionicons name="layers-outline" size={14} color={Vox.lime} />
        <View style={styles.layerCopy}>
          <Text style={styles.layerTitle}>OPENTOPOMAP</Text>
          <Text style={styles.layerSubTitle}>ÇEVRİMİÇİ KARO · {zoom}Z</Text>
        </View>
      </View>
      <View style={styles.offlineCapsule} accessibilityLabel="Çevrimdışı: karolar indirilmedi, çevrimdışı kullanım garantisi yok">
        <Ionicons name="cloud-offline-outline" size={13} color={Vox.amber} />
        <Text style={styles.offlineText}>ÇEVRİMDIŞI: karo indirilmedi · garanti yok</Text>
      </View>

      <View style={styles.topRightControls}>
        <View style={styles.zoomCapsule}>
          <Pressable accessibilityRole="button" accessibilityLabel="Yakınlaştır" onPress={() => setZoom((value) => Math.min(MAX_ZOOM, value + 1))} style={styles.controlButton}>
            <Ionicons name="add" size={19} color={Vox.text} />
          </Pressable>
          <View style={styles.controlDivider} />
          <Pressable accessibilityRole="button" accessibilityLabel="Uzaklaştır" onPress={() => setZoom((value) => Math.max(MIN_ZOOM, value - 1))} style={styles.controlButton}>
            <Ionicons name="remove" size={19} color={Vox.text} />
          </Pressable>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Konumumu al ve paylaş"
          onPress={() => onRequestLocation?.()}
          style={styles.locationRequestButton}
        >
          <Ionicons name="navigate-outline" size={16} color={Vox.cyan} />
          <Text style={styles.locationRequestText}>KONUMUM</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={liveLocationSharing ? "Canlı konum paylaşımını durdur" : liveLocationPending ? "Canlı konum isteği bekleniyor" : "Canlı konum paylaşımını başlat"}
          accessibilityHint="Ayrı kullanıcı izni gerektirir; durdurana veya radyo oturumu kapanana kadar güncel konumunuzu aktif eşlere gönderir."
          accessibilityState={{ disabled: liveLocationPending, selected: liveLocationSharing }}
          disabled={liveLocationPending}
          onPress={onToggleLiveLocation}
          style={[styles.liveLocationButton, liveLocationSharing && styles.liveLocationButtonOn, liveLocationPending && styles.pendingButton]}
        >
          <Ionicons name={liveLocationSharing ? "radio" : "radio-outline"} size={15} color={liveLocationSharing ? Vox.background : Vox.coral} />
          <Text style={[styles.liveLocationText, liveLocationSharing && styles.liveLocationTextOn]}>
            {liveLocationPending ? "BEKLENİYOR" : liveLocationSharing ? "CANLI · DURDUR" : "CANLI PAYLAŞ"}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={marker ? "Son konuma ortala" : "Andırın merkezine ortala"}
          onPress={() => {
            const target = marker ? { latitude: marker.latitude, longitude: marker.longitude } : ANDIRIN_CENTER;
            setCenter(target);
            setZoom(INITIAL_ZOOM);
            onCenter?.(target);
          }}
          style={styles.recenterButton}
        >
          <Ionicons name="locate-outline" size={16} color={Vox.cyan} />
          <Text style={styles.locationRequestText}>ORTALA</Text>
        </Pressable>
      </View>

      {route ? (
        <View style={styles.routeCapsule} accessibilityLabel={`Mesafe ${formatDistance(route.distanceM)}, yön ${Math.round(route.bearing)} derece ${route.direction}`}>
          <Ionicons name="navigate" size={13} color={Vox.cyan} />
          <Text style={styles.routeText}>{formatDistance(route.distanceM)}  ·  {Math.round(route.bearing)}° {route.direction}</Text>
          <Text numberOfLines={1} style={styles.routeName}>{selectedName ?? "SEÇİLİ KONUM"}</Text>
        </View>
      ) : null}

      <View style={styles.locationDock}>
        <View style={styles.coordinateCopy}>
          <Text numberOfLines={1} style={styles.coordinateTitle}>{selectedName ? `PAYLAŞILAN · ${selectedName}` : liveLocationSharing ? "CANLI KONUMUM" : marker ? "SON İSTENEN KONUM" : "HARİTA MERKEZİ"}</Text>
          <Text style={styles.coordinateText}>{formatCoordinates(activeTarget.latitude, activeTarget.longitude)}</Text>
        </View>
        <View style={styles.scaleBadge}><View style={styles.scaleLine} /><Text style={styles.scaleText}>{scaleLabel}</Text></View>
        <Pressable accessibilityRole="button" accessibilityLabel="Koordinatı kopyala" onPress={() => onCopyLocation?.(activeTarget)} style={styles.actionButton}>
          <Ionicons name="copy-outline" size={16} color={Vox.cyan} />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Koordinatı haritada aç" onPress={() => onOpenLocation?.(activeTarget)} style={styles.actionButton}>
          <Ionicons name="open-outline" size={16} color={Vox.cyan} />
        </Pressable>
      </View>

      <View pointerEvents="none" style={styles.mapAttribution}>
        <Text style={styles.mapAttributionText}>© OpenStreetMap · SRTM · OpenTopoMap · CC BY-SA 3.0</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  map: { flex: 1, width: "100%", overflow: "hidden", backgroundColor: "#1D322B", position: "relative" },
  tile: { width: TILE_SIZE, height: TILE_SIZE, position: "absolute" },
  layerCapsule: { position: "absolute", top: 10, left: 10, flexDirection: "row", alignItems: "center", gap: 7, borderRadius: 11, paddingHorizontal: 10, paddingVertical: 7, backgroundColor: "#071018E8", borderColor: "#FFFFFF30", borderWidth: 1 },
  layerCopy: { gap: 2 },
  layerTitle: { color: Vox.text, fontSize: 9, fontWeight: "900", letterSpacing: 0.7 },
  layerSubTitle: { color: Vox.muted, fontSize: 7, fontWeight: "800", letterSpacing: 0.4 },
  offlineCapsule: { position: "absolute", top: 53, left: 10, maxWidth: 210, flexDirection: "row", alignItems: "center", gap: 6, borderRadius: 9, paddingHorizontal: 8, paddingVertical: 6, backgroundColor: "#071018E8", borderColor: `${Vox.amber}88`, borderWidth: 1 },
  offlineText: { flex: 1, color: Vox.amber, fontSize: 8, lineHeight: 11, fontWeight: "800" },
  topRightControls: { position: "absolute", top: 10, right: 10, alignItems: "flex-end", gap: 7 },
  zoomCapsule: { flexDirection: "row", alignItems: "center", borderRadius: 11, borderWidth: 1, borderColor: "#FFFFFF30", backgroundColor: "#071018E8", overflow: "hidden" },
  controlButton: { width: 36, height: 34, alignItems: "center", justifyContent: "center" },
  controlDivider: { width: 1, height: 21, backgroundColor: "#FFFFFF22" },
  locationRequestButton: { minHeight: 34, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderRadius: 10, paddingHorizontal: 9, backgroundColor: "#071018E8", borderColor: "#FFFFFF30", borderWidth: 1 },
  liveLocationButton: { minHeight: 34, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderRadius: 10, paddingHorizontal: 9, backgroundColor: "#071018E8", borderColor: `${Vox.coral}88`, borderWidth: 1 },
  liveLocationButtonOn: { backgroundColor: Vox.coral, borderColor: Vox.coral },
  pendingButton: { opacity: 0.55 },
  liveLocationText: { color: Vox.coral, fontSize: 8, fontWeight: "900", letterSpacing: 0.45 },
  liveLocationTextOn: { color: Vox.background },
  locationRequestText: { color: Vox.text, fontSize: 8, fontWeight: "900", letterSpacing: 0.5 },
  recenterButton: { minHeight: 32, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderRadius: 10, paddingHorizontal: 9, backgroundColor: "#071018E8", borderColor: "#FFFFFF30", borderWidth: 1 },
  centerCrosshair: { position: "absolute", left: "50%", top: "50%", width: 0, height: 0, alignItems: "center", justifyContent: "center" },
  crosshairRing: { width: 27, height: 27, borderRadius: 14, borderWidth: 1.3, borderColor: "#071018CC", alignItems: "center", justifyContent: "center", backgroundColor: "#FFFFFF25" },
  crosshairDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: Vox.lime, borderColor: "#071018", borderWidth: 1 },
  markerLayer: { ...StyleSheet.absoluteFill },
  accuracyRing: { position: "absolute", borderWidth: 1.5, borderColor: `${Vox.cyan}CC`, backgroundColor: `${Vox.cyan}25` },
  currentMarker: { position: "absolute", alignItems: "center", justifyContent: "center" },
  currentMarkerHead: { width: 30, height: 30, borderRadius: 16, backgroundColor: Vox.cyan, alignItems: "center", justifyContent: "center", borderColor: "#071018", borderWidth: 2 },
  sharedPin: { position: "absolute", zIndex: 4, width: 26, height: 36, alignItems: "center" },
  sharedPinHead: { width: 25, height: 25, borderRadius: 13, backgroundColor: Vox.lime, alignItems: "center", justifyContent: "center", borderColor: "#071018", borderWidth: 2 },
  livePinHead: { backgroundColor: Vox.cyan },
  pinLabel: { position: "absolute", left: 22, top: 2, maxWidth: 94, borderRadius: 6, paddingHorizontal: 5, paddingVertical: 3, backgroundColor: "#071018E8", borderColor: `${Vox.lime}66`, borderWidth: 1 },
  pinLabelText: { color: Vox.text, fontSize: 8, fontWeight: "800" },
  livePinLabel: { maxWidth: 138, borderColor: `${Vox.cyan}88` },
  livePinLabelText: { color: Vox.cyan, fontSize: 8, fontWeight: "900" },
  livePinDetail: { color: Vox.text, fontSize: 7, fontWeight: "700", marginTop: 2 },
  routeCapsule: { position: "absolute", left: 10, right: 10, bottom: 74, minHeight: 31, flexDirection: "row", alignItems: "center", gap: 7, borderRadius: 10, paddingHorizontal: 9, paddingVertical: 6, backgroundColor: "#071018E8", borderColor: `${Vox.cyan}77`, borderWidth: 1 },
  routeText: { color: Vox.text, fontSize: 10, fontWeight: "900", fontVariant: ["tabular-nums"] },
  routeName: { flex: 1, color: Vox.muted, fontSize: 8, textAlign: "right", fontWeight: "800" },
  locationDock: { position: "absolute", left: 10, right: 10, bottom: 20, minHeight: 46, flexDirection: "row", alignItems: "center", gap: 7, borderRadius: 12, paddingHorizontal: 9, paddingVertical: 6, backgroundColor: "#071018E8", borderColor: "#FFFFFF30", borderWidth: 1 },
  coordinateCopy: { flex: 1, minWidth: 0, gap: 3 },
  coordinateTitle: { color: Vox.lime, fontSize: 7, fontWeight: "900", letterSpacing: 0.65 },
  coordinateText: { color: Vox.text, fontSize: 10, fontWeight: "800", fontVariant: ["tabular-nums"] },
  scaleBadge: { alignItems: "center", gap: 3, paddingHorizontal: 4 },
  scaleLine: { width: 24, height: 3, borderColor: Vox.text, borderWidth: 1 },
  scaleText: { color: Vox.text, fontSize: 7, fontWeight: "700" },
  actionButton: { width: 32, height: 32, borderRadius: 9, alignItems: "center", justifyContent: "center", backgroundColor: "#FFFFFF0B", borderColor: "#FFFFFF24", borderWidth: 1 },
  mapAttribution: { position: "absolute", bottom: 2, left: 8, right: 8, alignItems: "flex-end" },
  mapAttributionText: { color: "#FFFFFFCC", fontSize: 7, lineHeight: 9, fontWeight: "700", textShadowColor: "#071018", textShadowRadius: 3 },
  tileError: { position: "absolute", zIndex: 5, top: 94, left: 10, right: 10, borderRadius: 10, backgroundColor: "#071018EC", borderColor: Vox.amber, borderWidth: 1, padding: 9, flexDirection: "row", gap: 7, alignItems: "center" },
  tileErrorText: { flex: 1, fontSize: 10, lineHeight: 14, color: Vox.text, fontWeight: "600" },
});
