import { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  LayoutAnimation,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { isGlassEffectAPIAvailable, isLiquidGlassAvailable } from "expo-glass-effect";

import { colors, radius, spacing, typography } from "../theme.js";
import { GlassSurface } from "./glass-surface.js";

interface Props {
  draft: string;
  connected: boolean;
  editable: boolean;
  onChangeDraft: (draft: string) => void;
  onSend: () => void;
  onChooseSession: (() => void) | undefined;
}

const TOUCH_TARGET = 44;
const MAX_PROMPT_HEIGHT = 160;
const PROMPT_SCREEN_HEIGHT_DIVISOR = 3;
const PROMPT_PADDING = 10;
const PROMPT_LINE_HEIGHT = 24;
const MORPH_DURATION = 150;

export function ChatComposer({
  draft,
  connected,
  editable,
  onChangeDraft,
  onSend,
  onChooseSession,
}: Props) {
  const { fontScale, height } = useWindowDimensions();
  const minHeight = Math.max(
    TOUCH_TARGET,
    Math.ceil(PROMPT_LINE_HEIGHT * fontScale) + PROMPT_PADDING * 2,
  );
  const maxHeight = Math.max(
    minHeight,
    Math.min(MAX_PROMPT_HEIGHT, Math.floor(height / PROMPT_SCREEN_HEIGHT_DIVISOR)),
  );
  const [measuredHeight, setMeasuredHeight] = useState(0);
  const [editing, setEditing] = useState(false);
  const reduceMotion = useRef(true);
  const glass = useLiquidGlass();
  const promptHeight = Math.min(maxHeight, Math.max(minHeight, measuredHeight));
  const sendDisabled = !editable || !draft.trim();

  useEffect(() => {
    if (Platform.OS !== "ios") return;
    let readInitial = true;
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", (enabled) => {
      readInitial = false;
      reduceMotion.current = enabled;
    });
    const readPreference = async (): Promise<void> => {
      try {
        const enabled = await AccessibilityInfo.isReduceMotionEnabled();
        if (readInitial) reduceMotion.current = enabled;
      } catch {
        // Keep motion disabled when the system preference is unavailable.
      }
    };
    void readPreference();
    return () => {
      readInitial = false;
      subscription.remove();
    };
  }, []);

  const morph = (): void => {
    if (Platform.OS === "ios" && !reduceMotion.current) {
      LayoutAnimation.configureNext({
        duration: MORPH_DURATION,
        update: { type: LayoutAnimation.Types.easeInEaseOut },
      });
    }
  };
  const setFocus = (focused: boolean): void => {
    if (editing === focused) return;
    if (onChooseSession) morph();
    setEditing(focused);
  };

  return (
    <View style={styles.dock}>
      {onChooseSession && !editing ? (
        <GlassSurface glass={glass}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Switch session"
            onPress={onChooseSession}
            style={({ pressed }) => [styles.control, pressed && styles.pressed]}
          >
            <Text accessible={false} allowFontScaling={false} style={styles.switchGlyph}>
              ⇄
            </Text>
          </Pressable>
        </GlassSurface>
      ) : null}
      <GlassSurface glass={glass} style={styles.surface}>
        {/* The input measures its content independently of the animated glass frame. */}
        <View style={[styles.promptSlot, { height: promptHeight }]}>
          <TextInput
            accessibilityLabel="Message the agent"
            accessibilityHint={
              connected ? "Enter a prompt for this session" : "Sending is paused while offline"
            }
            editable={editable}
            value={draft}
            onChangeText={onChangeDraft}
            onFocus={() => setFocus(true)}
            onBlur={() => setFocus(false)}
            onLayout={({ nativeEvent }) => {
              const nextHeight = Math.ceil(nativeEvent.layout.height);
              if (nextHeight === measuredHeight) return;
              if (nextHeight !== promptHeight) morph();
              setMeasuredHeight(nextHeight);
            }}
            multiline
            style={[styles.prompt, { minHeight, maxHeight }]}
            placeholder="Message the agent"
            placeholderTextColor={colors.textMuted}
            selectionColor={colors.accent}
          />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Send message"
          accessibilityState={{ disabled: sendDisabled }}
          disabled={sendDisabled}
          onPress={onSend}
          style={({ pressed }) => [
            styles.control,
            sendDisabled ? styles.sendDisabled : styles.send,
            pressed && styles.pressed,
          ]}
        >
          <Text
            accessible={false}
            allowFontScaling={false}
            style={[styles.sendGlyph, sendDisabled && styles.disabledGlyph]}
          >
            ↑
          </Text>
        </Pressable>
      </GlassSurface>
    </View>
  );
}

function useLiquidGlass(): boolean {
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

const styles = StyleSheet.create({
  dock: { flexDirection: "row", alignItems: "flex-end", gap: spacing.sm },
  surface: {
    flex: 1,
    flexDirection: "row",
    alignItems: "flex-end",
    gap: spacing.sm,
    padding: spacing.xs,
    paddingLeft: spacing.lg,
  },
  control: {
    width: TOUCH_TARGET,
    height: TOUCH_TARGET,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  switchGlyph: { color: colors.text, fontSize: 22 },
  send: { backgroundColor: colors.accent },
  sendDisabled: { backgroundColor: colors.surfaceRaised },
  sendGlyph: { color: colors.textOnAccent, fontSize: 24, fontWeight: "600" },
  disabledGlyph: { color: colors.textMuted },
  pressed: { opacity: 0.75 },
  promptSlot: { flex: 1 },
  prompt: {
    ...typography.body,
    lineHeight: PROMPT_LINE_HEIGHT,
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    paddingVertical: PROMPT_PADDING,
    textAlignVertical: "top",
  },
});
