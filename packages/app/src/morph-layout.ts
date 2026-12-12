import { LayoutAnimation, Platform } from "react-native";

export function morphLayout(reduceMotion: boolean): void {
  if (Platform.OS === "ios" && !reduceMotion) {
    LayoutAnimation.configureNext(
      LayoutAnimation.create(
        180,
        LayoutAnimation.Types.easeInEaseOut,
        LayoutAnimation.Properties.opacity,
      ),
    );
  }
}
