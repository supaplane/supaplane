import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActionSheetIOS,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useHeaderHeight } from "@react-navigation/elements";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import type { AgentEvent } from "@echohello/protocol";

import { ConnectionBanner } from "../../src/components/ConnectionBanner.js";
import { Button } from "../../src/components/Button.js";
import { ChatComposer } from "../../src/components/chat-composer.js";
import { PermissionPrompt } from "../../src/components/PermissionPrompt.js";
import {
  pendingPermission,
  permissionResolveCommand,
  type PermissionDecisionName,
} from "../../src/permission-prompt.js";
import { useConnectionStore } from "../../src/state/connection-store.js";
import { colors, radius, spacing, typography } from "../../src/theme.js";

export default function SessionScreen() {
  const router = useRouter();
  const headerHeight = useHeaderHeight();
  const params = useLocalSearchParams<{ id: string }>();
  const workspaceId =
    typeof params.id === "string"
      ? params.id
      : Array.isArray(params.id)
        ? (params.id[0] ?? "")
        : "";

  const workspace = useConnectionStore((s) =>
    workspaceId ? (s.workspaces.get(workspaceId) ?? null) : null,
  );
  const sessions = useConnectionStore((s) => s.sessions);
  const client = useConnectionStore((s) => s.client);
  const recordEvent = useConnectionStore((s) => s.recordEvent);
  const clearEvents = useConnectionStore((s) => s.clearEvents);
  const status = useConnectionStore((s) => s.status);

  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const selectedSession = selectedSessionId ? sessions.get(selectedSessionId) : undefined;
  const activeSessionId =
    selectedSession?.workspaceId === workspaceId
      ? selectedSession.sessionId
      : (workspace?.activeSessionId ?? null);
  const activeSession = activeSessionId ? (sessions.get(activeSessionId) ?? null) : null;
  const availableSessions = Array.from(sessions.values()).filter(
    (session) => session.workspaceId === workspaceId,
  );
  const connected = status === "connected";

  const allEvents = useConnectionStore((s) => s.events);
  const events = useMemo(() => {
    if (!activeSessionId) return [] as AgentEvent[];
    return allEvents.get(activeSessionId) ?? [];
  }, [allEvents, activeSessionId]);

  const [sessionInput, setSessionInput] = useState(activeSessionId ?? "");
  const [drafts, setDrafts] = useState<Map<string, string>>(() => new Map());
  const [sentRequestIds, setSentRequestIds] = useState<Set<string>>(() => new Set());
  const targetSession = sessionInput.trim() || activeSessionId;
  const draft = targetSession ? (drafts.get(targetSession) ?? "") : "";
  const scrollRef = useRef<ScrollView>(null);
  const pending = useMemo(
    () => pendingPermission(events, activeSession?.status ?? null),
    [events, activeSession?.status],
  );
  const hasDecided = pending !== null && sentRequestIds.has(pending.requestId);

  useEffect(() => {
    setSessionInput(activeSessionId ?? "");
  }, [activeSessionId]);

  const setDraft = (value: string): void => {
    if (!targetSession) return;
    setDrafts((previous) => {
      const next = new Map(previous);
      if (value) next.set(targetSession, value);
      else next.delete(targetSession);
      return next;
    });
  };

  useEffect(() => {
    if (!client) return;
    const off = client.onAgentEvent((event) => recordEvent(event));
    return off;
  }, [client, recordEvent]);

  useEffect(() => {
    if (events.length === 0) return;
    const id = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 50);
    return () => clearTimeout(id);
  }, [events.length]);

  const send = (): void => {
    if (!client || !connected) return;
    const prompt = draft.trim();
    if (!targetSession || !prompt) return;
    client.sendCommand({
      type: "session.send",
      sessionId: targetSession,
      prompt,
      attachments: [],
    });
    setDraft("");
  };

  const chooseSession = (): void => {
    const choices = availableSessions.map(
      (session) => session.title ?? `${session.providerId} · ${session.sessionId}`,
    );
    ActionSheetIOS.showActionSheetWithOptions(
      {
        options: [...choices, "Cancel"],
        cancelButtonIndex: choices.length,
        userInterfaceStyle: "dark",
      },
      (index) => {
        const session = availableSessions[index];
        if (session) {
          setSelectedSessionId(session.sessionId);
          setSessionInput(session.sessionId);
        }
      },
    );
  };

  const start = (): void => {
    if (!client || !workspace) return;
    client.sendCommand({
      type: "session.start",
      workspaceId: workspace.workspaceId,
      providerId: "claude",
    });
  };

  const abort = (): void => {
    if (!client) return;
    if (!targetSession) return;
    client.sendCommand({ type: "session.abort", sessionId: targetSession });
  };

  const decide = (decision: PermissionDecisionName): void => {
    if (!client || !connected || pending === null || hasDecided) return;
    const { requestId } = pending;
    client.sendCommand(permissionResolveCommand(requestId, decision));
    setSentRequestIds((previous) => new Set(previous).add(requestId));
  };

  return (
    <SafeAreaView style={styles.root} edges={["top", "left", "right"]}>
      <Stack.Screen
        options={{
          title: workspace?.repoName ?? workspace?.cwd ?? "Session",
          headerRight: () => (
            <Pressable onPress={() => router.back()} hitSlop={8}>
              <Text style={styles.back}>Back</Text>
            </Pressable>
          ),
        }}
      />
      <ConnectionBanner />

      <View style={styles.metaRow}>
        <Text style={styles.meta} numberOfLines={1}>
          {workspace?.branch ?? "no branch"} · {workspace?.cwd ?? "unknown cwd"}
        </Text>
        <Text style={styles.metaDim}>
          {activeSession
            ? `${activeSession.providerId} · ${activeSession.status}`
            : "no active session"}
        </Text>
      </View>

      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={styles.flex}
        keyboardVerticalOffset={Platform.OS === "ios" ? headerHeight : 0}
      >
        <ScrollView
          ref={scrollRef}
          style={styles.transcript}
          contentContainerStyle={styles.transcriptContent}
          keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
          keyboardShouldPersistTaps="handled"
        >
          {events.length === 0 ? (
            <Text style={styles.empty}>
              {activeSession
                ? "Waiting for the agent. Send a prompt below to get started."
                : "No active session. Start one to begin streaming events."}
            </Text>
          ) : (
            events.map((event, index) => (
              <TranscriptLine key={`${event.type}-${index}-${event.ts}`} event={event} />
            ))
          )}
        </ScrollView>

        {pending !== null ? (
          <PermissionPrompt
            pending={pending}
            disabled={!client || !connected || hasDecided}
            onDecide={decide}
          />
        ) : null}

        <View style={styles.composer}>
          <View style={styles.sessionRow}>
            <TextInput
              style={styles.sessionInput}
              value={sessionInput}
              onChangeText={setSessionInput}
              placeholder="session id"
              placeholderTextColor={colors.textDim}
              autoCapitalize="none"
              autoCorrect={false}
            />
            {activeSessionId ? (
              <Pressable
                onPress={() => activeSessionId && clearEvents(activeSessionId)}
                style={styles.linkButton}
              >
                <Text style={styles.linkText}>clear</Text>
              </Pressable>
            ) : null}
          </View>
          {activeSession ? (
            <ChatComposer
              draft={draft}
              connected={connected}
              editable={!!client && connected}
              onChangeDraft={setDraft}
              onSend={send}
              onChooseSession={
                Platform.OS === "ios" && availableSessions.length > 1 ? chooseSession : undefined
              }
            />
          ) : null}
          {activeSession ? (
            <Button label="Abort" onPress={abort} variant="danger" />
          ) : (
            <Button label="Start" onPress={start} disabled={!client || !workspace} />
          )}
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function TranscriptLine({ event }: { event: AgentEvent }) {
  switch (event.type) {
    case "message.delta":
    case "message.final":
      return (
        <View style={styles.line}>
          <Text style={styles.lineKind}>msg</Text>
          <Text style={styles.lineText}>{event.text}</Text>
        </View>
      );
    case "tool.start":
      return (
        <View style={styles.line}>
          <Text style={[styles.lineKind, styles.toolKind]}>tool</Text>
          <Text style={styles.lineText}>▶ {event.name}</Text>
        </View>
      );
    case "tool.result":
      return (
        <View style={styles.line}>
          <Text style={[styles.lineKind, styles.toolKind]}>tool</Text>
          <Text style={styles.lineText}>
            ✓ {event.toolCallId} · {event.durationMs}ms
          </Text>
        </View>
      );
    case "status":
      return (
        <View style={styles.line}>
          <Text style={[styles.lineKind, styles.statusKind]}>status</Text>
          <Text style={styles.lineText}>{event.status}</Text>
        </View>
      );
    case "error":
      return (
        <View style={styles.line}>
          <Text style={[styles.lineKind, styles.errorKind]}>error</Text>
          <Text style={styles.lineText}>
            {event.code}: {event.message}
          </Text>
        </View>
      );
    case "permission_request":
      return (
        <View style={styles.line}>
          <Text style={[styles.lineKind, styles.warnKind]}>perm</Text>
          <Text style={styles.lineText}>{event.reason}</Text>
        </View>
      );
    case "tool.progress":
      return null;
    default: {
      const _exhaustive: never = event;
      return _exhaustive ? null : null;
    }
  }
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1 },
  back: { color: colors.accent, fontSize: 15 },
  metaRow: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    backgroundColor: colors.surface,
    gap: 2,
  },
  meta: { ...typography.caption, color: colors.text },
  metaDim: { ...typography.caption, color: colors.textDim },
  transcript: { flex: 1 },
  transcriptContent: { padding: spacing.lg, gap: spacing.sm, paddingBottom: spacing.xxl },
  empty: { ...typography.bodyMuted, textAlign: "center", marginTop: spacing.xl },
  line: { flexDirection: "row", gap: spacing.sm, alignItems: "flex-start" },
  lineKind: {
    ...typography.monoDim,
    width: 56,
    textTransform: "uppercase",
    paddingTop: 2,
  },
  lineText: { ...typography.mono, flex: 1, lineHeight: 20 },
  toolKind: { color: colors.info },
  statusKind: { color: colors.warning },
  errorKind: { color: colors.danger },
  warnKind: { color: colors.warning },
  composer: {
    padding: spacing.lg,
    gap: spacing.sm,
  },
  sessionRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  sessionInput: {
    flex: 1,
    backgroundColor: colors.bg,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    color: colors.text,
    fontFamily: "Menlo",
    fontSize: 12,
  },
  linkButton: { paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
  linkText: { ...typography.caption, color: colors.accent },
});
