import { Ionicons } from "@expo/vector-icons";
import { StyleSheet, View } from "react-native";

import { Vox } from "@/constants/vox-theme";

/** Source fallback for previews until the generated launcher asset is embedded in the native build. */
export function BrandMark({ size = 84 }: { size?: number }) {
  return (
    <View style={[styles.container, { width: size, height: size, borderRadius: size * 0.27 }]}>
      <View style={styles.contourOuter} />
      <View style={styles.contourInner} />
      <Ionicons name="radio-outline" size={size * 0.46} color={Vox.cyan} />
      <View style={styles.signal} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { alignItems: "center", justifyContent: "center", backgroundColor: Vox.surface, borderWidth: 1, borderColor: Vox.border, overflow: "hidden" },
  contourOuter: { position: "absolute", width: "77%", height: "46%", borderWidth: 1.5, borderColor: `${Vox.cyan}55`, borderRadius: 100, transform: [{ rotate: "-28deg" }], bottom: "13%" },
  contourInner: { position: "absolute", width: "56%", height: "30%", borderWidth: 1.5, borderColor: `${Vox.cyan}88`, borderRadius: 100, transform: [{ rotate: "-28deg" }], bottom: "17%" },
  signal: { position: "absolute", width: 8, height: 8, borderRadius: 4, backgroundColor: Vox.lime, top: "17%", right: "23%", shadowColor: Vox.lime, shadowOpacity: 0.6, shadowRadius: 8, elevation: 4 },
});
