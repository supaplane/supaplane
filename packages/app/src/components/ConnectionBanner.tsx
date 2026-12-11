import { StyleSheet, Text, View } from "react-native";

import { isSetupFailureCopy } from "../direct-connection-guidance.js";
import { useConnectionStore } from "../state/connection-store.js";
import { colors, spacing, typography } from "../theme.js";

export function ConnectionBanner() {
  const status = useConnectionStore((s) => s.status);
  const error = useConnectionStore((s) => s.error);
  const reconnectAttempt = useConnectionStore((s) => s.reconnectAttempt);

  if (status === "connected" || status === "idle") return null;

  const tone =
    status === "error" || status === "exhausted"
      ? { bg: colors.surfaceDanger, fg: colors.dangerText }
      : { bg: colors.surfaceWarning, fg: colors.warning };

  let label: string;
  if (status === "connecting") {
    label = "Connecting…";
  } else if (status === "reconnecting") {
    label = `Reconnecting (attempt ${reconnectAttempt})…`;
  } else if (status === "exhausted") {
    label = "Reconnect attempts exhausted";
  } else if (status === "error") {
    label =
      error && !isSetupFailureCopy(error) ? `Could not connect. ${error}` : "Could not connect";
  } else {
    label = "Disconnected";
  }

  return (
    <View style={[styles.bar, { backgroundColor: tone.bg }]}>
      <View style={[styles.dot, { backgroundColor: tone.fg }]} />
      <Text accessibilityLiveRegion="polite" style={[styles.label, { color: tone.fg }]}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    marginHorizontal: spacing.lg,
    borderRadius: spacing.xl,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    gap: spacing.sm,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  label: { ...typography.caption, flex: 1 },
});
