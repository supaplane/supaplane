import { LayoutAnimation, Platform } from "react-native";

const MORPH_DURATION_MS = 180;

export function morphLayout(reduceMotion: boolean): void {
  if (Platform.OS === "ios" && !reduceMotion) {
    LayoutAnimation.configureNext(
      LayoutAnimation.create(
        MORPH_DURATION_MS,
        LayoutAnimation.Types.easeInEaseOut,
        LayoutAnimation.Properties.opacity,
      ),
    );
  }
}
