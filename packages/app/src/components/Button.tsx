import { ActivityIndicator, StyleSheet, Text } from "react-native";

import { colors, spacing, typography } from "../theme.js";
import { GlassButton } from "./glass-button.js";
import { useLiquidGlass } from "./glass-surface.js";

interface Props {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  variant?: "primary" | "secondary" | "danger";
}

export function Button({ label, onPress, disabled, loading, variant = "primary" }: Props) {
  const glass = useLiquidGlass();
  const isDisabled = !!(disabled || loading);
  const tone = variant === "primary" ? "accent" : variant === "danger" ? "danger" : "neutral";
  const color =
    variant === "primary"
      ? colors.accentSoft
      : variant === "danger"
        ? colors.dangerText
        : colors.text;
  return (
    <GlassButton
      glass={glass}
      tone={tone}
      accessibilityLabel={label}
      accessibilityState={{ disabled: isDisabled, busy: !!loading }}
      disabled={isDisabled}
      onPress={onPress}
      contentStyle={styles.button}
    >
      {loading ? (
        <ActivityIndicator color={color} />
      ) : (
        <Text style={[styles.label, { color }]}>{label}</Text>
      )}
    </GlassButton>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 48,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  label: { ...typography.body, fontWeight: "600", textAlign: "center" },
});
