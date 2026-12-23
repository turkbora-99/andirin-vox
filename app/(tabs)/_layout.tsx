import { Ionicons } from "@expo/vector-icons";
import { Tabs } from "expo-router";
import { Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Vox } from "@/constants/vox-theme";
import { useRadio } from "@/lib/radio-context";

export default function TabLayout() {
  const insets = useSafeAreaInsets();
  const { unreadCount } = useRadio();
  const bottomPadding = Platform.OS === "web" ? 9 : Math.max(insets.bottom, 8);
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: Vox.cyan,
        tabBarInactiveTintColor: Vox.muted,
        tabBarStyle: { height: 59 + bottomPadding, paddingTop: 7, paddingBottom: bottomPadding, backgroundColor: Vox.background, borderTopColor: Vox.border, borderTopWidth: 1 },
        tabBarLabelStyle: { fontSize: 9, fontWeight: "800", letterSpacing: 0.4 },
        tabBarBadgeStyle: { backgroundColor: Vox.coral, color: Vox.background, fontSize: 9, fontWeight: "900" },
      }}
    >
      <Tabs.Screen name="index" options={{ title: "Telsiz", tabBarIcon: ({ color, size }) => <Ionicons name="radio-outline" color={String(color)} size={size} /> }} />
      <Tabs.Screen name="map" options={{ title: "Arazi", tabBarIcon: ({ color, size }) => <Ionicons name="map-outline" color={String(color)} size={size} /> }} />
      <Tabs.Screen name="messages" options={{ title: "Mesajlar", tabBarBadge: unreadCount ? (unreadCount > 99 ? "99+" : unreadCount) : undefined, tabBarIcon: ({ color, size }) => <Ionicons name="chatbubble-ellipses-outline" color={String(color)} size={size} /> }} />
      <Tabs.Screen name="settings" options={{ title: "Ayarlar", tabBarIcon: ({ color, size }) => <Ionicons name="options-outline" color={String(color)} size={size} /> }} />
    </Tabs>
  );
}
