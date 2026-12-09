import { useEffect } from "react";
import { Stack, useNavigationContainerRef, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { useConnectionStore } from "../src/state/connection-store.js";

export default function RootLayout(): React.JSX.Element {
  const router = useRouter();
  const navigation = useNavigationContainerRef();
  const hydrate = useConnectionStore((s) => s.hydrate);
  const status = useConnectionStore((s) => s.status);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  useEffect(() => {
    const syncRoute = (): void => {
      if (
        status === "idle" ||
        status === "disconnected" ||
        status === "error" ||
        status === "exhausted"
      ) {
        router.replace("/connect");
      } else if (status === "connected" || status === "connecting" || status === "reconnecting") {
        router.replace("/sessions");
      }
    };

    if (!navigation.isReady()) return navigation.addListener("ready", syncRoute);
    syncRoute();
  }, [status, router, navigation]);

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
            sheetAllowedDetents: [0.55, 1],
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
