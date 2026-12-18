import Feather from "@expo/vector-icons/Feather";
import type { SessionStatus } from "@echohello/protocol";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { chatModel } from "../chat-model.js";
import type { SessionRow } from "../session-search.js";
import { colors, radius, spacing, typography } from "../theme.js";
import { ModelIcon } from "./model-mark.js";

const rowStates = {
  idle: { label: "Ready", color: colors.textMuted },
  running: { label: "Working", color: colors.success },
  waiting: { label: "Needs attention", color: colors.accentSoft },
  paused: { label: "Paused", color: colors.textSecondary },
  error: { label: "Error", color: colors.dangerText },
  done: { label: "Done", color: colors.textMuted },
} satisfies Record<SessionStatus, { label: string; color: string }>;

const noSession = { label: "No active session", color: colors.textMuted };
const blocked = { label: "Workspace blocked", color: colors.accentSoft };
const MARK_SIZE = 40;
const ICON_SIZE = 20;
const LARGE_ICON_SIZE = 26;
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const dateFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

export function SessionListRow({
  row,
  largeText,
  onPress,
}: {
  row: SessionRow;
  largeText: boolean;
  onPress: () => void;
}) {
  const { workspace, session } = row;
  const name = workspace.repoName || workspace.cwd;
  const title = session ? session.title?.trim() || "Untitled chat" : name;
  const model = session ? chatModel(session) : null;
  const state =
    workspace.freshness === "blocked" && (!session || session.status === "idle")
      ? blocked
      : session
        ? rowStates[session.status]
        : noSession;
  const metadata = [session ? name : undefined, workspace.branch].filter(Boolean).join(" · ");
  const updated = new Date(session?.updatedAt ?? workspace.updatedAt);
  const when = Number.isFinite(updated.getTime())
    ? (updated.toDateString() === new Date().toDateString() ? timeFormat : dateFormat).format(
        updated,
      )
    : undefined;
  const iconSize = largeText ? LARGE_ICON_SIZE : ICON_SIZE;
  const mark = (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.mark}
    >
      {model ? (
        <ModelIcon mark={model.mark} size={iconSize} />
      ) : (
        <Feather
          allowFontScaling={false}
          name="folder"
          size={iconSize}
          color={colors.textSecondary}
        />
      )}
    </View>
  );
  const context = metadata ? (
    <Text
      style={[styles.context, largeText && styles.largeContext]}
      numberOfLines={largeText ? 0 : 2}
    >
      {metadata}
    </Text>
  ) : null;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, metadata, model?.label, state.label, when]
        .filter(Boolean)
        .join(", ")}
      onPress={onPress}
      style={({ pressed }) => [styles.row, largeText && styles.largeRow, pressed && styles.pressed]}
    >
      {largeText ? null : mark}
      <View style={styles.copy}>
        <Text style={styles.title} numberOfLines={largeText ? 0 : 2}>
          {title}
        </Text>
        {largeText ? (
          <View style={styles.contextLine}>
            {mark}
            {context}
          </View>
        ) : (
          context
        )}
        <View style={styles.detail}>
          <View style={[styles.status, largeText && styles.largeStatus]}>
            <View
              style={[styles.dot, largeText && styles.largeDot, { backgroundColor: state.color }]}
            />
            <Text style={[typography.caption, styles.stateLabel, { color: state.color }]}>
              {state.label}
            </Text>
          </View>
          {when ? <Text style={styles.time}>{when}</Text> : null}
        </View>
      </View>
      {largeText ? null : (
        <Feather
          accessible={false}
          allowFontScaling={false}
          name="chevron-right"
          size={16}
          color={colors.textDim}
        />
      )}
    </Pressable>
  );
}

export function SessionListSeparator({ largeText }: { largeText: boolean }) {
  return <View style={[styles.separator, largeText && styles.largeSeparator]} />;
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    minHeight: 76,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.md,
    borderRadius: spacing.lg,
    borderCurve: "continuous",
  },
  pressed: { backgroundColor: colors.surface },
  largeRow: { paddingVertical: spacing.lg },
  mark: {
    width: MARK_SIZE,
    height: MARK_SIZE,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceRaised,
    alignItems: "center",
    justifyContent: "center",
  },
  copy: { flex: 1, minWidth: 0, gap: spacing.xs },
  title: { ...typography.body, fontSize: 17, fontWeight: "600" },
  context: { ...typography.caption, fontSize: 13 },
  contextLine: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },
  largeContext: { flex: 1 },
  detail: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    columnGap: spacing.sm,
    rowGap: spacing.xs,
  },
  status: { flexDirection: "row", alignItems: "center", gap: spacing.xs, flexShrink: 1 },
  largeStatus: { gap: spacing.sm },
  stateLabel: { flexShrink: 1 },
  dot: { width: 5, height: 5, borderRadius: radius.pill },
  largeDot: { width: 8, height: 8 },
  time: { ...typography.caption, fontVariant: ["tabular-nums"] },
  separator: {
    marginStart: spacing.sm + MARK_SIZE + spacing.md,
    marginEnd: spacing.sm,
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.borderSubtle,
  },
  largeSeparator: { marginStart: spacing.sm },
});
