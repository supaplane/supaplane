import { useEffect, useState } from "react";
import { AccessibilityInfo, Platform } from "react-native";

export function useReduceMotion(): boolean {
  const [reduceMotion, setReduceMotion] = useState(true);
  useEffect(() => {
    if (Platform.OS === "web") {
      const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
      const update = (): void => setReduceMotion(preference.matches);
      update();
      preference.addEventListener("change", update);
      return () => preference.removeEventListener("change", update);
    }

    let readInitial = true;
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", (enabled) => {
      readInitial = false;
      setReduceMotion(enabled);
    });
    const readPreference = async (): Promise<void> => {
      try {
        const enabled = await AccessibilityInfo.isReduceMotionEnabled();
        if (readInitial) setReduceMotion(enabled);
      } catch {
        // Keep motion disabled when the preference is unavailable.
      }
    };
    void readPreference();
    return () => {
      readInitial = false;
      subscription.remove();
    };
  }, []);
  return reduceMotion;
}
