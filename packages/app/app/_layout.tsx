import { useEffect } from "react";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useWindowDimensions } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { useConnectionStore } from "../src/state/connection-store.js";
import { ACCESSIBILITY_FONT_SCALE } from "../src/theme.js";

const MEDIUM_SHEET_DETENT = 0.55;

export default function RootLayout(): React.JSX.Element {
  const hydrate = useConnectionStore((s) => s.hydrate);
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale >= ACCESSIBILITY_FONT_SCALE;

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.bg },
          headerTintColor: colors.text,
          headerTitleStyle: { color: colors.text },
          contentStyle: { backgroundColor: colors.bg },
        }}
      >
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="connect" options={{ headerShown: false }} />
        <Stack.Screen name="sessions" options={{ headerShown: false }} />
        <Stack.Screen name="session/[id]" options={{ headerShown: true }} />
        <Stack.Screen
          name="chat-options"
          options={{
            headerShown: false,
            presentation: "formSheet",
            sheetAllowedDetents: largeText ? [1] : [MEDIUM_SHEET_DETENT, 1],
            sheetGrabberVisible: true,
            sheetCornerRadius: 28,
          }}
        />
        <Stack.Screen
          name="chat-activity"
          options={{
            headerShown: false,
            presentation: "formSheet",
            sheetAllowedDetents: [MEDIUM_SHEET_DETENT, 1],
            sheetGrabberVisible: true,
            sheetCornerRadius: 28,
          }}
        />
      </Stack>
    </SafeAreaProvider>
  );
}

const colors = {
  bg: "#0a0a0f",
  text: "#e5e5e5",
};
