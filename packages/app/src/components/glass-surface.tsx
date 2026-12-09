import { type PropsWithChildren, useEffect, useState } from "react";
import {
  AccessibilityInfo,
  Platform,
  type StyleProp,
  StyleSheet,
  View,
  type ViewStyle,
} from "react-native";
import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from "expo-glass-effect";

import { colors } from "../theme.js";

export function GlassSurface({
  glass,
  children,
  style,
}: PropsWithChildren<{ glass: boolean; style?: StyleProp<ViewStyle> }>) {
  return (
    <View style={[glassStyles.shape, glassStyles.surface, style]}>
      {glass ? (
        <GlassView
          pointerEvents="none"
          colorScheme="dark"
          glassEffectStyle="regular"
          style={[StyleSheet.absoluteFill, glassStyles.shape]}
        />
      ) : (
        <View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, glassStyles.shape, glassStyles.solid]}
        />
      )}
      {children}
    </View>
  );
}

export function useLiquidGlass(): boolean {
  const [reduceTransparency, setReduceTransparency] = useState(true);

  useEffect(() => {
    if (Platform.OS !== "ios") return;
    let readInitial = true;
    const subscription = AccessibilityInfo.addEventListener(
      "reduceTransparencyChanged",
      (enabled) => {
        readInitial = false;
        setReduceTransparency(enabled);
      },
    );
    const readPreference = async (): Promise<void> => {
      try {
        const enabled = await AccessibilityInfo.isReduceTransparencyEnabled();
        if (readInitial) setReduceTransparency(enabled);
      } catch {
        // Keep the solid surface when the system preference is unavailable.
      }
    };
    void readPreference();
    return () => {
      readInitial = false;
      subscription.remove();
    };
  }, []);

  return (
    Platform.OS === "ios" &&
    !reduceTransparency &&
    isGlassEffectAPIAvailable() &&
    isLiquidGlassAvailable()
  );
}

const glassStyles = StyleSheet.create({
  shape: { borderRadius: 28 },
  surface: { overflow: "hidden" },
  solid: {
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.borderControl,
  },
});
