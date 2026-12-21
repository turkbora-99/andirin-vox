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

export function TerrainMap({ marker, onCenter }: { marker: SharedLocation | null; onCenter?: (center: { latitude: number; longitude: number }) => void }) {
  const [center, setCenter] = useState(ANDIRIN_CENTER);
  const [zoom, setZoom] = useState(INITIAL_ZOOM);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [tilesUnavailable, setTilesUnavailable] = useState(false);
  const dragOrigin = useRef<{ x: number; y: number } | null>(null);
  const dragZoom = useRef(INITIAL_ZOOM);
  const viewRef = useRef({ center, zoom });
  useEffect(() => { viewRef.current = { center, zoom }; }, [center, zoom]);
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
  const markerScreen = marker ? (() => {
    const position = project(marker.latitude, marker.longitude, zoom);
    return { x: viewport.width / 2 + position.x - centerWorld.x, y: viewport.height / 2 + position.y - centerWorld.y };
  })() : null;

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
          <Ionicons name="cloud-offline-outline" size={18} color={Vox.amber} />
          <Text style={styles.tileErrorText}>Topoğrafik karo bağlantısı yok. GPS ve yerel PTT internetten bağımsızdır.</Text>
        </View>
      ) : null}
      <View pointerEvents="none" style={styles.centerCrosshair}>
        <View style={styles.crosshairRing}>
          <View style={styles.crosshairDot} />
        </View>
      </View>
      <View pointerEvents="none" style={styles.centerLabel}>
        <Text style={styles.centerLabelTitle}>HARİTA MERKEZİ</Text>
        <Text style={styles.centerLabelCoordinate}>{formatCoordinates(center.latitude, center.longitude)}</Text>
      </View>
      {markerScreen && markerScreen.x > -24 && markerScreen.x < viewport.width + 24 && markerScreen.y > -42 && markerScreen.y < viewport.height + 8 ? (
        <View pointerEvents="none" style={[styles.markerPin, { left: markerScreen.x - 17, top: markerScreen.y - 36 }]}>
          <View style={styles.markerHalo}>
            <Ionicons name="navigate" size={16} color={Vox.background} />
          </View>
        </View>
      ) : null}
      <View style={styles.mapTopLeft}>
        <View style={styles.layerBadge}><View style={styles.layerDot} /><Text style={styles.layerBadgeText}>TOPO / {zoom}Z</Text></View>
      </View>
      <View pointerEvents="none" style={styles.mapAttribution}>
        <Text style={styles.mapAttributionText}>© OpenStreetMap · SRTM · OpenTopoMap · CC BY-SA 3.0</Text>
      </View>
      <View style={styles.zoomControls}>
        <Pressable accessibilityRole="button" accessibilityLabel="Yakınlaştır" onPress={() => setZoom((z) => Math.min(MAX_ZOOM, z + 1))} style={styles.zoomButton}>
          <Ionicons name="add" size={21} color={Vox.text} />
        </Pressable>
        <View style={styles.zoomDivider} />
        <Pressable accessibilityRole="button" accessibilityLabel="Uzaklaştır" onPress={() => setZoom((z) => Math.max(MIN_ZOOM, z - 1))} style={styles.zoomButton}>
          <Ionicons name="remove" size={21} color={Vox.text} />
        </Pressable>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={marker ? "Paylaşılan konuma odaklan" : "Andırın merkezine dön"}
        onPress={() => {
          const target = marker ? { latitude: marker.latitude, longitude: marker.longitude } : ANDIRIN_CENTER;
          setCenter(target);
          setZoom(INITIAL_ZOOM);
          onCenter?.(target);
        }}
        style={styles.recenterButton}
      >
        <Ionicons name="locate-outline" size={17} color={Vox.cyan} />
      </Pressable>
      <View style={styles.scaleBadge}><View style={styles.scaleLine} /><Text style={styles.scaleText}>{scaleLabel}</Text></View>
    </View>
  );
}

const styles = StyleSheet.create({
  map: { width: "100%", height: 430, overflow: "hidden", borderRadius: 20, backgroundColor: "#1D322B", borderColor: Vox.border, borderWidth: 1, position: "relative" },
  tile: { width: TILE_SIZE, height: TILE_SIZE, position: "absolute" },
  mapTopLeft: { position: "absolute", top: 12, left: 12 },
  mapAttribution: { position: "absolute", top: 48, left: 12, maxWidth: 225, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 4, backgroundColor: "#071018D9" },
  mapAttributionText: { color: Vox.text, fontSize: 7, lineHeight: 10, fontWeight: "700" },
  layerBadge: { flexDirection: "row", alignItems: "center", gap: 7, borderRadius: 8, paddingHorizontal: 9, paddingVertical: 7, backgroundColor: "#071018E8", borderColor: "#88A89A55", borderWidth: 1 },
  layerDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: Vox.lime },
  layerBadgeText: { color: Vox.text, fontSize: 9, fontWeight: "900", letterSpacing: 1.2 },
  zoomControls: { position: "absolute", right: 12, top: 12, overflow: "hidden", borderRadius: 12, borderWidth: 1, borderColor: "#FFFFFF30", backgroundColor: "#071018E8" },
  zoomButton: { width: 42, height: 42, alignItems: "center", justifyContent: "center" },
  zoomDivider: { height: 1, backgroundColor: "#FFFFFF22", marginHorizontal: 8 },
  recenterButton: { position: "absolute", right: 12, bottom: 54, width: 42, height: 42, borderRadius: 12, borderWidth: 1, borderColor: "#FFFFFF30", backgroundColor: "#071018E8", alignItems: "center", justifyContent: "center" },
  centerCrosshair: { position: "absolute", left: "50%", top: "50%", width: 0, height: 0, alignItems: "center", justifyContent: "center" },
  crosshairRing: { width: 27, height: 27, borderRadius: 14, borderWidth: 1.3, borderColor: "#071018CC", alignItems: "center", justifyContent: "center", backgroundColor: "#FFFFFF25" },
  crosshairDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: Vox.lime, borderColor: "#071018", borderWidth: 1 },
  centerLabel: { position: "absolute", bottom: 12, left: 12, borderRadius: 9, paddingHorizontal: 9, paddingVertical: 6, backgroundColor: "#071018E8" },
  centerLabelTitle: { color: Vox.lime, fontSize: 8, fontWeight: "900", letterSpacing: 1.2 },
  centerLabelCoordinate: { color: Vox.text, fontSize: 9, marginTop: 2, fontVariant: ["tabular-nums"] },
  markerPin: { position: "absolute", alignItems: "center", justifyContent: "center" },
  markerHalo: { width: 30, height: 30, borderRadius: 16, backgroundColor: Vox.cyan, alignItems: "center", justifyContent: "center", borderColor: "#071018", borderWidth: 2 },
  scaleBadge: { position: "absolute", bottom: 14, right: 64, alignItems: "center", gap: 3, backgroundColor: "#071018C8", paddingHorizontal: 8, paddingVertical: 5, borderRadius: 7 },
  scaleLine: { width: 30, height: 3, borderColor: Vox.text, borderWidth: 1 },
  scaleText: { color: Vox.text, fontSize: 8, fontWeight: "700" },
  tileError: { position: "absolute", zIndex: 5, top: 70, left: 14, right: 14, borderRadius: 10, backgroundColor: "#071018EC", borderColor: Vox.amber, borderWidth: 1, padding: 10, flexDirection: "row", gap: 8, alignItems: "center" },
  tileErrorText: { flex: 1, fontSize: 11, lineHeight: 15, color: Vox.text, fontWeight: "600" },
});
