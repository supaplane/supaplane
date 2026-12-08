import type { PropsWithChildren } from "react";
import { type StyleProp, StyleSheet, View, type ViewStyle } from "react-native";
import { GlassView } from "expo-glass-effect";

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

const glassStyles = StyleSheet.create({
  shape: { borderRadius: 28 },
  surface: { overflow: "hidden" },
  solid: {
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.borderControl,
  },
});
