import { useMemo, useRef, useState, type ReactElement } from "react";
import {
  ActivityIndicator,
  FlatList,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import Feather from "@expo/vector-icons/Feather";
import type { AgentEvent, SessionStatus } from "@echohello/protocol";

import type { chatModel } from "../chat-model.js";
import {
  chatTranscript,
  groupToolCalls,
  toolDiff,
  toolKind,
  toolPreview,
  toolStatus,
  type LocalPrompt,
  type TranscriptItem,
  type ToolGroup,
} from "../chat-transcript.js";
import { colors, radius, spacing, typography } from "../theme.js";
import { useReduceMotion } from "../use-reduce-motion.js";
import { GlassButton } from "./glass-button.js";
import { useLiquidGlass } from "./glass-surface.js";
import { ModelIcon } from "./model-mark.js";

interface Props {
  events: readonly AgentEvent[];
  prompts: readonly LocalPrompt[];
  model: ReturnType<typeof chatModel> | null;
  status: SessionStatus;
  pendingRequestId?: string | undefined;
  footer?: ReactElement | null;
  onInspect: (itemKey: string) => void;
}

const FOLLOW_DISTANCE = 72;
const ICON_SIZE = 15;

export function ChatThread({
  events,
  prompts,
  model,
  status,
  pendingRequestId,
  footer,
  onInspect,
}: Props) {
  const list = useRef<FlatList<TranscriptItem | ToolGroup>>(null);
  const following = useRef(true);
  const userScrolling = useRef(false);
  const previousOffset = useRef(0);
  const [showLatest, setShowLatest] = useState(false);
  const reduceMotion = useReduceMotion();
  const glass = useLiquidGlass();
  const rows = useMemo(
    () =>
      groupToolCalls(chatTranscript(events, prompts)).filter(
        (row) => row.kind !== "permission" || row.requestId !== pendingRequestId,
      ),
    [events, prompts, pendingRequestId],
  );
  const working = status === "running";

  const followLatest = (): void => {
    if (following.current && !userScrolling.current) list.current?.scrollToEnd({ animated: false });
  };
  const trackScroll = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>): void => {
    const { contentOffset, contentSize, layoutMeasurement } = nativeEvent;
    const distance = contentSize.height - contentOffset.y - layoutMeasurement.height;
    const nearEnd = distance <= FOLLOW_DISTANCE;
    const userMoved =
      Platform.OS === "web" ? contentOffset.y < previousOffset.current : userScrolling.current;
    previousOffset.current = contentOffset.y;
    // Viewport changes can increase the distance without the reader scrolling away.
    if (following.current && !nearEnd && !userMoved) return;
    if (following.current === nearEnd) return;
    following.current = nearEnd;
    setShowLatest(!nearEnd);
  };
  const jumpToLatest = (): void => {
    userScrolling.current = false;
    following.current = true;
    setShowLatest(false);
    list.current?.scrollToEnd({ animated: !reduceMotion });
  };

  return (
    <View style={styles.thread}>
      <FlatList
        ref={list}
        data={rows}
        keyExtractor={(row) => row.key}
        contentContainerStyle={styles.content}
        keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={followLatest}
        onLayout={followLatest}
        onScrollBeginDrag={() => {
          userScrolling.current = true;
        }}
        onScrollEndDrag={({ nativeEvent }) => {
          if (!nativeEvent.velocity?.y) userScrolling.current = false;
        }}
        onMomentumScrollEnd={() => {
          userScrolling.current = false;
        }}
        onScroll={trackScroll}
        scrollEventThrottle={32}
        renderItem={({ item, index }) => (
          <ChatItem
            item={item}
            status={status}
            model={index === 0 || rows[index - 1]?.kind === "prompt" ? model : null}
            onInspect={onInspect}
          />
        )}
        ListEmptyComponent={
          pendingRequestId || working ? null : (
            <View style={styles.empty}>
              <Feather
                accessible={false}
                name="message-square"
                size={28}
                color={colors.textMuted}
              />
              <Text style={typography.title}>{model ? "No messages yet" : "No active chat"}</Text>
              <Text style={styles.emptyDescription}>
                {model ? "Send a prompt to begin." : "Create a chat to talk to an agent."}
              </Text>
            </View>
          )
        }
        ListFooterComponent={
          footer ??
          (working ? (
            <View style={styles.working} accessibilityLiveRegion="polite">
              {reduceMotion ? (
                <Feather
                  accessible={false}
                  name="activity"
                  size={ICON_SIZE}
                  color={colors.accent}
                />
              ) : (
                <ActivityIndicator accessible={false} size="small" color={colors.accent} />
              )}
              <Text style={typography.caption}>Agent working</Text>
            </View>
          ) : null)
        }
      />
      {showLatest ? (
        <View style={styles.jump}>
          <GlassButton glass={glass} onPress={jumpToLatest} contentStyle={styles.jumpButton}>
            <Feather accessible={false} name="arrow-down" size={ICON_SIZE} color={colors.text} />
            <Text style={styles.jumpLabel}>Latest</Text>
          </GlassButton>
        </View>
      ) : null}
    </View>
  );
}

function ChatItem({
  item,
  model,
  status,
  onInspect,
}: {
  item: TranscriptItem | ToolGroup;
  model: Props["model"];
  status: SessionStatus;
  onInspect: Props["onInspect"];
}) {
  switch (item.kind) {
    case "prompt":
      return (
        <View style={styles.prompt}>
          <Text style={styles.promptLabel}>You</Text>
          <Text selectable style={styles.message}>
            {item.text}
          </Text>
        </View>
      );
    case "reply":
      return (
        <View style={styles.reply}>
          {model ? (
            <View style={styles.identity}>
              <ModelIcon mark={model.mark} />
              <Text style={styles.identityLabel}>{model.label}</Text>
            </View>
          ) : null}
          <Text selectable style={styles.message}>
            {item.text}
          </Text>
        </View>
      );
    case "reasoning":
      return (
        <ActivityRow
          icon="layers"
          label="Thinking"
          preview=""
          status=""
          onPress={() => onInspect(item.key)}
        />
      );
    case "tool":
      return (
        <ActivityRow
          icon={toolKind(item.name)}
          label={activityName(item.name)}
          preview={toolPreview(item.input)}
          status={toolDiff(item) ? "View diff" : toolStatus(item, status)}
          onPress={() => onInspect(item.key)}
        />
      );
    case "tools":
      return (
        <ActivityRow
          icon="layers"
          label={`${item.calls.length} tool calls`}
          preview={item.calls.map((call) => activityName(call.name)).join(" · ")}
          status={item.calls.some((call) => toolDiff(call)) ? "Includes diff" : ""}
          onPress={() => onInspect(item.key)}
        />
      );
    case "error":
    case "permission": {
      const error = item.kind === "error";
      return (
        <View style={[styles.notice, error && styles.error]}>
          <Feather
            accessible={false}
            name={error ? "alert-circle" : "shield"}
            size={ICON_SIZE}
            color={error ? colors.dangerText : colors.warning}
          />
          <View style={styles.activityCopy}>
            <Text style={styles.noticeTitle}>{error ? "Agent error" : "Approval requested"}</Text>
            <Text selectable style={typography.bodyMuted}>
              {item.text}
            </Text>
          </View>
        </View>
      );
    }
    default: {
      const unexpected: never = item;
      return unexpected;
    }
  }
}

function activityName(name: string): string {
  return toolKind(name) === "terminal" ? "Shell" : name.replace(/_/g, " ");
}

function ActivityRow({
  icon,
  label,
  preview,
  status,
  onPress,
}: {
  icon: React.ComponentProps<typeof Feather>["name"];
  label: string;
  preview: string;
  status: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[label, preview, status].filter(Boolean).join(", ")}
      accessibilityHint="Opens details"
      onPress={onPress}
      style={({ pressed }) => [styles.activity, pressed && styles.pressed]}
    >
      <Feather accessible={false} name={icon} size={ICON_SIZE} color={colors.textMuted} />
      <View style={styles.activityCopy}>
        <View style={styles.activityTitle}>
          <Text style={styles.activityLabel} numberOfLines={1}>
            {label}
          </Text>
          {status ? <Text style={styles.activityStatus}>{status}</Text> : null}
        </View>
        {preview ? (
          <Text style={styles.preview} numberOfLines={1}>
            {preview}
          </Text>
        ) : null}
      </View>
      <Feather accessible={false} name="chevron-right" size={ICON_SIZE} color={colors.textMuted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  thread: { flex: 1 },
  content: {
    padding: spacing.lg,
    paddingBottom: spacing.xl,
    gap: spacing.sm,
    width: "100%",
    maxWidth: 720,
    alignSelf: "center",
  },
  empty: {
    alignItems: "center",
    gap: spacing.sm,
    paddingTop: spacing.xxl,
    paddingHorizontal: spacing.lg,
  },
  emptyDescription: { ...typography.bodyMuted, textAlign: "center" },
  prompt: {
    alignSelf: "flex-end",
    maxWidth: "86%",
    backgroundColor: colors.surfaceRaised,
    borderRadius: spacing.lg,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    gap: spacing.xs,
    marginBottom: spacing.sm,
  },
  promptLabel: { ...typography.caption, color: colors.textSecondary, fontWeight: "600" },
  reply: { gap: spacing.sm, paddingVertical: spacing.xs },
  identity: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  identityLabel: {
    ...typography.caption,
    color: colors.textSecondary,
    fontWeight: "600",
    flexShrink: 1,
  },
  message: { ...typography.body, fontSize: 16, lineHeight: 24 },
  activity: {
    minHeight: 44,
    borderRadius: spacing.xl,
    backgroundColor: colors.surface,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  activityCopy: { flex: 1, gap: spacing.xs, minWidth: 0 },
  activityTitle: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: spacing.sm },
  activityLabel: {
    ...typography.caption,
    color: colors.textSecondary,
    fontWeight: "600",
    flexShrink: 1,
  },
  activityStatus: { ...typography.caption, flexShrink: 1 },
  preview: {
    ...typography.mono,
    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
    color: colors.textMuted,
  },
  notice: {
    flexDirection: "row",
    gap: spacing.sm,
    backgroundColor: colors.surfaceWarning,
    padding: spacing.md,
    borderRadius: radius.lg,
  },
  error: { backgroundColor: colors.surfaceDanger },
  noticeTitle: { ...typography.body, fontWeight: "600" },
  working: {
    flexDirection: "row",
    gap: spacing.sm,
    alignItems: "center",
    paddingVertical: spacing.sm,
  },
  jump: { position: "absolute", bottom: spacing.xs, alignSelf: "center" },
  jumpButton: {
    minHeight: 44,
    paddingHorizontal: spacing.lg,
    flexDirection: "row",
    gap: spacing.sm,
    alignItems: "center",
  },
  jumpLabel: { ...typography.caption, color: colors.text, fontWeight: "600" },
  pressed: { opacity: 0.7 },
});
