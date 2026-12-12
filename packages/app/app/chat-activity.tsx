import { useMemo } from "react";
import { Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import Feather from "@expo/vector-icons/Feather";

import {
  chatTranscript,
  groupToolCalls,
  payloadPreview,
  toolDiff,
  toolKind,
  toolStatus,
  type ToolCall,
} from "../src/chat-transcript.js";
import { GlassButton } from "../src/components/glass-button.js";
import { useLiquidGlass } from "../src/components/glass-surface.js";
import { useConnectionStore } from "../src/state/connection-store.js";
import { colors, radius, spacing, typography } from "../src/theme.js";

export default function ChatActivity() {
  const router = useRouter();
  const { workspaceId, sessionId, itemKey } = useLocalSearchParams<{
    workspaceId: string;
    sessionId: string;
    itemKey: string;
  }>();
  const session = useConnectionStore((state) => state.sessions.get(sessionId));
  const events = useConnectionStore((state) => state.events.get(sessionId));
  const rows = useMemo(() => {
    if (!events || !session || session.workspaceId !== workspaceId) return [];
    return chatTranscript(events);
  }, [events, session, workspaceId]);
  // An individual tool key remains addressable if a later result changes the group.
  const item =
    groupToolCalls(rows).find((row) => row.key === itemKey) ??
    rows.find((row) => row.key === itemKey);
  const reasoning = item?.kind === "reasoning" ? item.text : undefined;
  const glass = useLiquidGlass();
  const diffsOnly = itemKey === "changes";
  const tools = diffsOnly
    ? rows.filter((row): row is ToolCall => row.kind === "tool" && !!toolDiff(row))
    : item?.kind === "tools"
      ? item.calls
      : item?.kind === "tool"
        ? [item]
        : [];
  const title = diffsOnly ? "File diffs" : reasoning === undefined ? "Tool details" : "Thinking";

  const close = (): void => {
    if (router.canGoBack()) router.back();
    else router.replace("/sessions");
  };

  return (
    <SafeAreaView style={styles.sheet} edges={["left", "right", "bottom"]}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <Text accessibilityRole="header" style={typography.title}>
            {title}
          </Text>
          <GlassButton
            glass={glass}
            accessibilityLabel={`Close ${title.toLowerCase()}`}
            onPress={close}
            contentStyle={styles.close}
          >
            <Feather accessible={false} name="x" size={20} color={colors.text} />
          </GlassButton>
        </View>
        {tools.length ? (
          tools.map((tool) => {
            const diff = toolDiff(tool);
            return (
              <View key={tool.key} style={styles.toolDetails}>
                <View style={styles.summary}>
                  <View style={styles.icon}>
                    <Feather
                      accessible={false}
                      name={toolKind(tool.name)}
                      size={19}
                      color={colors.accent}
                    />
                  </View>
                  <View style={styles.captions}>
                    <Text style={styles.toolName} selectable>
                      {tool.name}
                    </Text>
                    <Text style={typography.caption}>
                      {toolStatus(tool, session?.status ?? "idle")}
                      {tool.result ? ` · ${tool.result.durationMs} ms` : ""}
                    </Text>
                  </View>
                </View>
                {!diffsOnly && tool.input !== undefined ? (
                  <DetailSection label="Input" value={tool.input} />
                ) : null}
                {!diffsOnly && tool.progress !== undefined && !tool.result ? (
                  <DetailSection label="Progress" value={tool.progress} />
                ) : null}
                {diff ? (
                  <DetailSection label="File diff" value={diff} diff />
                ) : tool.result ? (
                  <DetailSection label="Result" value={tool.result.output} />
                ) : null}
              </View>
            );
          })
        ) : reasoning === undefined ? (
          <Text style={typography.bodyMuted}>This activity is no longer available.</Text>
        ) : (
          <DetailSection label="Agent notes" value={reasoning} prose />
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function DetailSection({
  label,
  value,
  prose,
  diff,
}: {
  label: string;
  value: unknown;
  prose?: boolean;
  diff?: boolean;
}) {
  const { text, truncated } = useMemo(() => payloadPreview(value), [value]);
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>
        {label}
      </Text>
      <Text style={[styles.payload, prose && styles.prose]} selectable>
        {diff
          ? text.split("\n").map((line, index) => (
              <Text
                key={index}
                style={
                  line.startsWith("+") ? styles.added : line.startsWith("-") ? styles.removed : null
                }
              >
                {index ? "\n" : ""}
                {line}
              </Text>
            ))
          : text || "No content"}
      </Text>
      {truncated ? (
        <Text style={typography.caption}>Showing the first part of this output.</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.lg, paddingTop: spacing.xl, gap: spacing.lg },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  close: { width: 44, height: 44 },
  summary: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.md,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
  },
  icon: {
    backgroundColor: colors.surfaceRaised,
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.md,
  },
  captions: { flex: 1, gap: spacing.xs },
  toolDetails: { gap: spacing.md },
  added: { color: colors.success },
  removed: { color: colors.dangerText },
  toolName: { ...typography.body, fontWeight: "600" },
  section: { gap: spacing.sm },
  sectionTitle: { ...typography.body, fontWeight: "600" },
  payload: {
    ...typography.mono,
    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
    lineHeight: 20,
    backgroundColor: colors.surface,
    padding: spacing.md,
    borderRadius: radius.lg,
  },
  prose: { ...typography.body, fontFamily: undefined, lineHeight: 23 },
});
