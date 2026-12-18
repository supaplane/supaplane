import { useRef, useState } from "react";
import {
  type GestureResponderEvent,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import Feather from "@expo/vector-icons/Feather";

import type { chatModel } from "../chat-model.js";
import { morphLayout } from "../morph-layout.js";
import { ACCESSIBILITY_FONT_SCALE, colors, radius, spacing, typography } from "../theme.js";
import { useReduceMotion } from "../use-reduce-motion.js";
import { GlassSurface, useLiquidGlass } from "./glass-surface.js";
import { ModelIcon } from "./model-mark.js";

interface Props {
  draft: string;
  connected: boolean;
  canSend: boolean;
  canSteer: boolean;
  model: ReturnType<typeof chatModel>;
  queueMode: boolean;
  onChangeDraft: (draft: string) => void;
  onSend: () => void;
  onSteer: () => void;
  onOptions: () => void;
  onAttachments: () => void;
}

const TOUCH_TARGET = 44;
const LINE_HEIGHT = 22;
const PROMPT_PADDING = 10;
const EXPAND_SWIPE_DISTANCE = 28;
const COMPACT_LIMIT = 140;
const EXPANDED_MAX_HEIGHT = 220;
const HEIGHT_DIVISOR = 3;
const EXPANDED_MIN_HEIGHT = 108;
const FOCUSED_MIN_HEIGHT = 54;
const COLLAPSED_MIN_HEIGHT = 44;

export function ChatComposer({
  draft,
  connected,
  canSend,
  canSteer,
  model,
  queueMode,
  onChangeDraft,
  onSend,
  onSteer,
  onOptions,
  onAttachments,
}: Props) {
  const { fontScale, height } = useWindowDimensions();
  const largeText = fontScale >= ACCESSIBILITY_FONT_SCALE;
  const [expanded, setExpanded] = useState(false);
  const [focused, setFocused] = useState(false);
  const [showDictationHint, setShowDictationHint] = useState(false);
  const input = useRef<TextInput>(null);
  const handleTouch = useRef<{ pageX: number; pageY: number } | null>(null);
  const reduceMotion = useReduceMotion();
  const glass = useLiquidGlass();
  const scaledLine = Math.ceil(LINE_HEIGHT * fontScale);
  const lineHeight = Math.max(TOUCH_TARGET, scaledLine + PROMPT_PADDING * 2);
  const compactLimit = largeText
    ? Math.max(COMPACT_LIMIT, scaledLine * 2 + PROMPT_PADDING * 2)
    : COMPACT_LIMIT;
  const maxHeight = Math.max(
    lineHeight,
    Math.min(expanded ? EXPANDED_MAX_HEIGHT : compactLimit, Math.floor(height / HEIGHT_DIVISOR)),
  );
  const minHeight = Math.min(
    maxHeight,
    Math.max(
      lineHeight,
      expanded ? EXPANDED_MIN_HEIGHT : focused ? FOCUSED_MIN_HEIGHT : COLLAPSED_MIN_HEIGHT,
    ),
  );
  const canSubmit = canSend && !!draft.trim();
  const canSteerDraft = connected && canSteer && !!draft.trim();
  const sendDisabled = !canSubmit && !canSteerDraft;

  const resize = (next: boolean): void => {
    if (next === expanded) return;
    morphLayout(reduceMotion);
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
    <GlassSurface glass={glass} cornerRadius={32} style={styles.surface}>
      <View style={styles.promptSlot}>
        <TextInput
          ref={input}
          accessibilityLabel="Message the agent"
          accessibilityHint={connected ? undefined : "Sending is paused while offline"}
          value={draft}
          onChangeText={onChangeDraft}
          onFocus={() => {
            morphLayout(reduceMotion);
            setFocused(true);
          }}
          onBlur={() => {
            morphLayout(reduceMotion);
            setFocused(false);
            setShowDictationHint(false);
          }}
          multiline
          keyboardAppearance="dark"
          style={[styles.prompt, { minHeight, maxHeight }]}
          placeholder={largeText ? "Message" : "Message the agent"}
          placeholderTextColor={colors.textMuted}
          selectionColor={colors.accent}
        />
        <View
          style={styles.expander}
          onTouchStart={({ nativeEvent }) => {
            handleTouch.current = { pageX: nativeEvent.pageX, pageY: nativeEvent.pageY };
          }}
          onTouchEnd={finishSwipe}
          onTouchCancel={() => {
            handleTouch.current = null;
          }}
        >
          <ComposerButton
            label={expanded ? "Collapse draft" : "Expand draft"}
            icon={expanded ? "minimize-2" : "maximize-2"}
            onPress={() => resize(!expanded)}
          />
        </View>
      </View>
      {showDictationHint ? (
        <Text accessibilityLiveRegion="polite" style={styles.dictationHint}>
          Tap the microphone on the keyboard to dictate.
        </Text>
      ) : null}
      <View style={styles.controls}>
        <ComposerButton label="Attachments" icon="plus" onPress={onAttachments} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${model.label}, model options`}
          onPress={onOptions}
          style={({ pressed }) => [styles.model, pressed && styles.pressed]}
        >
          <ModelIcon mark={model.mark} />
          <Text style={styles.modelLabel} numberOfLines={1} maxFontSizeMultiplier={1.75}>
            {model.label}
          </Text>
          <Feather accessible={false} name="chevron-down" size={13} color={colors.textSecondary} />
        </Pressable>
        <View style={styles.trailing}>
          <ComposerButton
            label="Keyboard dictation"
            icon="mic"
            onPress={() => {
              input.current?.focus();
              setShowDictationHint(true);
            }}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              queueMode
                ? canSteerDraft && !canSubmit
                  ? "Steer agent"
                  : "Queue message"
                : "Send message"
            }
            accessibilityHint={canSteer ? "Hold to steer the running agent" : undefined}
            accessibilityActions={canSteer ? [{ name: "steer", label: "Steer agent" }] : []}
            onAccessibilityAction={({ nativeEvent }) => {
              if (nativeEvent.actionName === "steer") onSteer();
            }}
            accessibilityState={{ disabled: sendDisabled }}
            disabled={sendDisabled}
            onPress={canSubmit ? onSend : null}
            onLongPress={canSteerDraft ? onSteer : null}
            style={({ pressed }) => [
              styles.control,
              sendDisabled ? styles.sendDisabled : styles.send,
              pressed && styles.pressed,
            ]}
          >
            <Feather
              accessible={false}
              name={queueMode ? "layers" : "arrow-up"}
              size={20}
              color={sendDisabled ? colors.textMuted : colors.textOnAccent}
            />
          </Pressable>
        </View>
      </View>
    </GlassSurface>
  );
}

function ComposerButton({
  label,
  icon,
  onPress,
}: {
  label: string;
  icon: React.ComponentProps<typeof Feather>["name"];
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.control, styles.secondary, pressed && styles.pressed]}
    >
      <Feather accessible={false} name={icon} size={19} color={colors.text} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  surface: { padding: spacing.sm },
  controls: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  trailing: {
    marginLeft: "auto",
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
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
    minWidth: TOUCH_TARGET,
    alignItems: "center",
    minHeight: TOUCH_TARGET,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    gap: spacing.xs,
    backgroundColor: "rgba(255, 255, 255, 0.06)",
  },
  modelLabel: { ...typography.caption, color: colors.text, fontWeight: "600", flexShrink: 1 },
  secondary: {
    backgroundColor: "rgba(255, 255, 255, 0.06)",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  send: { backgroundColor: colors.accent },
  sendDisabled: { backgroundColor: colors.surfaceRaised },
  pressed: { opacity: 0.72 },
  promptSlot: { marginHorizontal: spacing.xs },
  expander: { position: "absolute", right: 0, top: 0 },
  prompt: {
    ...typography.body,
    lineHeight: LINE_HEIGHT,
    paddingStart: spacing.sm,
    paddingEnd: TOUCH_TARGET + spacing.xs,
    paddingVertical: PROMPT_PADDING,
    textAlignVertical: "top",
  },
  dictationHint: { ...typography.caption, marginHorizontal: spacing.md, paddingBottom: spacing.xs },
});
