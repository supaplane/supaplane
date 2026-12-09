import { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  type GestureResponderEvent,
  LayoutAnimation,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";

import type { chatModel } from "../chat-model.js";
import { colors, radius, spacing, typography } from "../theme.js";
import { GlassSurface, useLiquidGlass } from "./glass-surface.js";
import { ModelIcon } from "./model-mark.js";

interface Props {
  draft: string;
  connected: boolean;
  editable: boolean;
  onChangeDraft: (draft: string) => void;
  onSend: () => void;
  model: ReturnType<typeof chatModel>;
  onOptions: () => void;
  onAttachments: () => void;
}

const TOUCH_TARGET = 44;
const MAX_PROMPT_HEIGHT = 160;
const MAX_EXPANDED_HEIGHT = 240;
const EXPANDED_PROMPT_HEIGHT = 112;
const PROMPT_SCREEN_HEIGHT_DIVISOR = 3;
const PROMPT_PADDING = 10;
const PROMPT_LINE_HEIGHT = 24;
const MORPH_DURATION = 150;
const EXPAND_SWIPE_DISTANCE = 32;

export function ChatComposer({
  draft,
  connected,
  editable,
  onChangeDraft,
  onSend,
  model,
  onOptions,
  onAttachments,
}: Props) {
  const { fontScale, height } = useWindowDimensions();
  const [expanded, setExpanded] = useState(false);
  const lineHeight = Math.max(
    TOUCH_TARGET,
    Math.ceil(PROMPT_LINE_HEIGHT * fontScale) + PROMPT_PADDING * 2,
  );
  const maxHeight = Math.max(
    lineHeight,
    Math.min(
      expanded ? MAX_EXPANDED_HEIGHT : MAX_PROMPT_HEIGHT,
      Math.floor(height / PROMPT_SCREEN_HEIGHT_DIVISOR),
    ),
  );
  const minHeight = expanded
    ? Math.min(maxHeight, Math.max(lineHeight, EXPANDED_PROMPT_HEIGHT))
    : lineHeight;
  const [measuredHeight, setMeasuredHeight] = useState(0);
  const handleTouch = useRef<{ pageX: number; pageY: number } | null>(null);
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
  const resize = (next: boolean): void => {
    if (next === expanded) return;
    morph();
    setExpanded(next);
  };
  const finishSwipe = ({ nativeEvent }: GestureResponderEvent): void => {
    const start = handleTouch.current;
    handleTouch.current = null;
    if (!start) return;
    const dy = nativeEvent.pageY - start.pageY;
    if (
      Math.abs(dy) >= EXPAND_SWIPE_DISTANCE &&
      Math.abs(dy) > Math.abs(nativeEvent.pageX - start.pageX)
    ) {
      resize(dy < 0);
    }
  };

  return (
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
      <View style={styles.controls}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Attachment options"
          onPress={onAttachments}
          style={({ pressed }) => [
            styles.control,
            styles.secondary,
            glass && styles.glassControl,
            pressed && styles.pressed,
          ]}
        >
          <Text accessible={false} allowFontScaling={false} style={styles.glyph}>
            +
          </Text>
        </Pressable>
        <View
          onTouchStart={({ nativeEvent }) => {
            const { pageX, pageY } = nativeEvent;
            handleTouch.current = { pageX, pageY };
          }}
          onTouchEnd={finishSwipe}
          onTouchCancel={() => {
            handleTouch.current = null;
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={expanded ? "Collapse draft" : "Expand draft"}
            accessibilityState={{ expanded }}
            onPress={() => resize(!expanded)}
            style={({ pressed }) => [
              styles.control,
              styles.secondary,
              glass && styles.glassControl,
              pressed && styles.pressed,
            ]}
          >
            <View accessible={false} style={[styles.chevron, expanded && styles.chevronDown]} />
          </Pressable>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${model.label}, chat options`}
          onPress={onOptions}
          style={({ pressed }) => [
            styles.model,
            styles.secondary,
            glass && styles.glassControl,
            pressed && styles.pressed,
          ]}
        >
          <ModelIcon mark={model.mark} />
          <Text style={styles.modelLabel} numberOfLines={1}>
            {model.label}
          </Text>
          <View accessible={false} style={[styles.chevron, styles.chevronDown]} />
        </Pressable>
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
      </View>
    </GlassSurface>
  );
}

const styles = StyleSheet.create({
  surface: {
    padding: spacing.sm,
  },
  controls: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  control: {
    width: TOUCH_TARGET,
    height: TOUCH_TARGET,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  model: {
    flexDirection: "row",
    flexShrink: 1,
    alignItems: "center",
    minHeight: TOUCH_TARGET,
    marginLeft: "auto",
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    gap: spacing.sm,
  },
  modelLabel: { ...typography.caption, color: colors.text, fontWeight: "600", flexShrink: 1 },
  secondary: {
    backgroundColor: colors.surfaceRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  glassControl: { backgroundColor: "#ffffff12", borderColor: "#ffffff1f" },
  glyph: { color: colors.text, fontSize: 24 },
  chevron: {
    width: 7,
    height: 7,
    borderTopWidth: 1.5,
    borderLeftWidth: 1.5,
    borderColor: colors.textSecondary,
    marginTop: 4,
    transform: [{ rotate: "45deg" }],
  },
  chevronDown: { transform: [{ rotate: "225deg" }], marginTop: -4 },
  send: { backgroundColor: colors.accent },
  sendDisabled: { backgroundColor: colors.surfaceRaised },
  sendGlyph: { color: colors.textOnAccent, fontSize: 24, fontWeight: "600" },
  disabledGlyph: { color: colors.textMuted },
  pressed: { opacity: 0.75 },
  promptSlot: { marginHorizontal: spacing.sm },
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
