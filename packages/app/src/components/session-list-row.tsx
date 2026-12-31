import { providerActivity, providerBrand } from "@echohello/client";
import { useState } from "react";
import { ProviderMark } from "./provider-mark.js";
import Feather from "@expo/vector-icons/Feather";
import type { SessionStatus } from "@echohello/protocol";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { chatModel } from "../chat-model.js";
import type { SessionRow } from "../session-search.js";
import { colors, radius, spacing, typography } from "../theme.js";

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
const STACK_WIDTH = 61;
const MARK_SIZE = 40;
const ICON_SIZE = 20;
const LARGE_ICON_SIZE = 32;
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
  const [open, setOpen] = useState(false);
  const activity = session ? providerActivity(session) : null;
  const mark = activity ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Agent activity for ${title}`}
      accessibilityState={{ expanded: open }}
      onPress={() => setOpen(!open)}
      onAccessibilityEscape={() => setOpen(false)}
      style={[styles.stack, largeText && styles.largeStack]}
    >
      {activity.visible.map((item, index) => (
        <View
          key={item.bindingId}
          style={[
            styles.coin,
            largeText && styles.largeMark,
            index > 0 && styles.overlap,
            { backgroundColor: item.past ? "#4c4946" : providerBrand(item.providerId).dark },
          ]}
        >
          {activity.extra > 0 && index === activity.visible.length - 1 ? (
            <Text allowFontScaling={false} style={styles.count}>
              +{activity.extra}
            </Text>
          ) : (
            <ProviderMark
              id={item.providerId}
              size={largeText ? LARGE_ICON_SIZE : 14}
              color={item.past ? "#d1c8bf" : "white"}
            />
          )}
        </View>
      ))}
    </Pressable>
  ) : (
    <View style={[styles.mark, largeText && styles.largeMark]}>
      <Feather
        accessible={false}
        allowFontScaling={false}
        name="folder"
        size={iconSize}
        color={colors.textSecondary}
      />
    </View>
  );
  const working = activity?.working ?? 0;
  const approvals = activity?.approvals ?? 0;
  const report = session?.latestReport;
  const isBlockedReport = report?.kind === "blocked";
  const roleLabel =
    session?.role === "coordinator"
      ? "Coordinator"
      : session?.role === "worker"
        ? "Worker"
        : session?.role === "reviewer"
          ? "Reviewer"
          : null;
  const isNestedChild = session?.role === "worker" || session?.role === "reviewer";
  const statusColor = isBlockedReport ? "#f0c065" : working ? "#7ad3a6" : state.color;
  const statusLabel = isBlockedReport ? "Blocked" : working ? `${working} working` : state.label;
  const context = largeText ? (
    <View style={styles.contextLine}>
      {!activity ? mark : null}
      <View style={styles.copy}>
        {session ? (
          <Text maxFontSizeMultiplier={2} style={styles.repo}>
            {name}
          </Text>
        ) : null}
        {workspace.branch ? (
          <Text maxFontSizeMultiplier={2} style={styles.context}>
            {workspace.branch}
          </Text>
        ) : null}
      </View>
    </View>
  ) : metadata ? (
    <Text style={styles.context} numberOfLines={2}>
      {metadata}
    </Text>
  ) : null;

  return (
    <View>
      <View style={[styles.row, largeText && styles.largeRow, isNestedChild && styles.nestedRow]}>
        {!largeText && activity ? mark : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={[
            roleLabel,
            title,
            metadata,
            model?.label,
            statusLabel,
            approvals ? `${approvals} awaiting approval` : undefined,
            report?.summary,
            when,
          ]
            .filter(Boolean)
            .join(", ")}
          onPress={onPress}
          style={({ pressed }) => [
            styles.link,
            largeText && { flex: 0 },
            pressed && styles.pressed,
          ]}
        >
          {!activity && !largeText ? mark : null}
          <View style={[styles.copy, largeText && styles.largeCopy]}>
            <View style={styles.titleRow}>
              <Text
                maxFontSizeMultiplier={2.1}
                style={styles.title}
                numberOfLines={largeText ? 0 : 2}
              >
                {title}
              </Text>
              {roleLabel ? (
                <Text
                  maxFontSizeMultiplier={1.6}
                  style={[
                    styles.rolePill,
                    session?.role === "coordinator" && styles.coordinatorPill,
                  ]}
                >
                  {roleLabel}
                </Text>
              ) : null}
            </View>
            {context}
            {report ? (
              <Text style={styles.reportLine} numberOfLines={1} maxFontSizeMultiplier={1.8}>
                {report.summary}
              </Text>
            ) : null}
            <View style={styles.detail}>
              <View style={[styles.status, largeText && styles.largeStatus]}>
                <View
                  style={[
                    styles.dot,
                    largeText && styles.largeDot,
                    { backgroundColor: statusColor },
                  ]}
                />
                <Text
                  maxFontSizeMultiplier={2}
                  style={[typography.caption, styles.stateLabel, { color: statusColor }]}
                >
                  {statusLabel}
                </Text>
              </View>
              {isBlockedReport ? (
                <Text maxFontSizeMultiplier={2} style={styles.attentionPill}>
                  Blocked
                </Text>
              ) : null}
              {approvals > 0 ? (
                <Text maxFontSizeMultiplier={2} style={styles.approval}>
                  ! {approvals}
                </Text>
              ) : null}
              {when ? (
                <Text maxFontSizeMultiplier={2} style={styles.time}>
                  {when}
                </Text>
              ) : null}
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
        {largeText && activity ? mark : null}
      </View>
      {open && activity
        ? activity.items.map((item) => (
            <View key={item.bindingId} style={styles.agent}>
              <ProviderMark id={item.providerId} size={15} />
              <Text style={[typography.caption, styles.stateLabel]}>
                {providerBrand(item.providerId).label} {session?.providerActivity && item.bindingId}{" "}
                · {item.details}
              </Text>
            </View>
          ))
        : null}
    </View>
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
  stack: {
    width: STACK_WIDTH,
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  largeStack: { width: "auto", justifyContent: "flex-start" },
  coin: {
    width: 29,
    height: 29,
    borderRadius: radius.pill,
    borderWidth: 2,
    borderColor: colors.bg,
    alignItems: "center",
    justifyContent: "center",
  },
  overlap: { marginStart: -12 },
  count: { fontSize: 11, color: "white" },
  nestedRow: { marginStart: spacing.md },
  titleRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs, flexWrap: "wrap" },
  rolePill: {
    ...typography.caption,
    fontSize: 11,
    color: colors.textSecondary,
    backgroundColor: colors.surfaceRaised,
    paddingHorizontal: spacing.xs,
    paddingVertical: 1,
    borderRadius: radius.pill,
    overflow: "hidden",
  },
  coordinatorPill: { color: colors.accent, fontWeight: "600" },
  reportLine: { ...typography.caption, fontSize: 12, color: colors.textSecondary },
  attentionPill: {
    ...typography.caption,
    color: "#f0c065",
    fontWeight: "600",
  },
  approval: { ...typography.caption, color: "#f0c065" },
  agent: { flexDirection: "row", alignItems: "center", gap: spacing.sm, padding: spacing.sm },
  link: { flex: 1, minHeight: 44, flexDirection: "row", gap: spacing.md, alignItems: "center" },
  pressed: { backgroundColor: colors.surface },
  largeRow: {
    flexDirection: "column",
    alignItems: "stretch",
    paddingVertical: spacing.lg,
    paddingHorizontal: 0,
  },
  largeCopy: { gap: spacing.md },
  largeMark: { width: 48, height: 48 },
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
  contextLine: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  repo: { ...typography.body, fontWeight: "500" },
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
  largeDot: { width: 10, height: 10 },
  time: { ...typography.caption, fontVariant: ["tabular-nums"] },
  separator: {
    marginStart: spacing.sm + STACK_WIDTH + spacing.md,
    marginEnd: spacing.sm,
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.borderSubtle,
  },
  largeSeparator: { marginStart: 0, marginEnd: 0 },
});
