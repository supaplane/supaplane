import { GlassView } from "expo-glass-effect";
import {
  Pressable,
  StyleSheet,
  View,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { colors, radius } from "../theme.js";

interface Props extends Omit<PressableProps, "style"> {
  glass: boolean;
  tone?: "neutral" | "accent" | "danger";
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
}

const tints = {
  neutral: "rgba(255, 255, 255, 0.08)",
  accent: "rgba(232, 179, 61, 0.30)",
  danger: "rgba(196, 92, 92, 0.22)",
} as const;

export function GlassButton({ glass, tone = "neutral", style, contentStyle, ...props }: Props) {
  const control = (
    <Pressable
      accessibilityRole="button"
      {...props}
      style={({ pressed }) => [styles.control, contentStyle, pressed && styles.pressed]}
    />
  );
  const shape = [styles.shape, style, props.disabled && styles.disabled];

  if (glass) {
    return (
      <GlassView
        isInteractive={!props.disabled}
        glassEffectStyle="regular"
        colorScheme="dark"
        tintColor={tints[tone]}
        style={shape}
      >
        {control}
      </GlassView>
    );
  }

  return <View style={[styles.solid, styles[tone], shape]}>{control}</View>;
}

const styles = StyleSheet.create({
  shape: { borderRadius: radius.pill, borderCurve: "continuous" },
  solid: { borderWidth: StyleSheet.hairlineWidth },
  neutral: { backgroundColor: colors.surfaceRaised, borderColor: colors.borderControl },
  accent: { backgroundColor: colors.surfaceWarning, borderColor: colors.accent },
  danger: { backgroundColor: colors.surfaceDanger, borderColor: colors.danger },
  control: { minHeight: 44, minWidth: 44, alignItems: "center", justifyContent: "center" },
  pressed: { opacity: 0.76 },
  disabled: { opacity: 0.5 },
});
