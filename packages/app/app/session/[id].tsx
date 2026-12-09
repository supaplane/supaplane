import { useEffect, useMemo, useRef, useState } from "react";
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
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
import { chatModel } from "../../src/chat-model.js";
import {
  pendingPermission,
  permissionResolveCommand,
  type PermissionDecisionName,
} from "../../src/permission-prompt.js";
import { useConnectionStore } from "../../src/state/connection-store.js";
import { useStartupRedirect } from "../../src/use-startup-redirect.js";
import { colors, spacing, typography } from "../../src/theme.js";

export default function SessionScreen() {
  useStartupRedirect();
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
  const status = useConnectionStore((s) => s.status);

  const selectedSessionId = useConnectionStore(
    (s) => s.selectedSessions.get(workspaceId) ?? workspace?.activeSessionId ?? null,
  );
  const activeSession =
    (selectedSessionId ? sessions.get(selectedSessionId) : undefined) ??
    Array.from(sessions.values()).find((session) => session.workspaceId === workspaceId) ??
    null;
  const activeSessionId = activeSession?.sessionId ?? null;
  const connected = status === "connected";

  const allEvents = useConnectionStore((s) => s.events);
  const events = useMemo(() => {
    if (!activeSessionId) return [] as AgentEvent[];
    return allEvents.get(activeSessionId) ?? [];
  }, [allEvents, activeSessionId]);

  const [drafts, setDrafts] = useState<Map<string, string>>(() => new Map());
  const [sentRequestIds, setSentRequestIds] = useState<Set<string>>(() => new Set());
  const draft = activeSessionId ? (drafts.get(activeSessionId) ?? "") : "";
  const scrollRef = useRef<ScrollView>(null);
  const pending = useMemo(
    () => pendingPermission(events, activeSession?.status ?? null),
    [events, activeSession?.status],
  );
  const hasDecided = pending !== null && sentRequestIds.has(pending.requestId);

  const setDraft = (value: string): void => {
    if (!activeSessionId) return;
    setDrafts((previous) => {
      const next = new Map(previous);
      if (value) next.set(activeSessionId, value);
      else next.delete(activeSessionId);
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
    if (!activeSessionId || !prompt) return;
    client.sendCommand({
      type: "session.send",
      sessionId: activeSessionId,
      prompt,
      attachments: [],
    });
    setDraft("");
  };

  const openOptions = (section: "new" | "attachments"): void => {
    Keyboard.dismiss();
    router.push({
      pathname: "/chat-options",
      params: { workspaceId, sessionId: activeSessionId ?? "", section },
    });
  };

  const decide = (decision: PermissionDecisionName): void => {
    if (!client || !connected || pending === null || hasDecided) return;
    const { requestId } = pending;
    client.sendCommand(permissionResolveCommand(requestId, decision));
    setSentRequestIds((previous) => new Set(previous).add(requestId));
  };

  return (
    <SafeAreaView style={styles.root} edges={["top", "left", "right", "bottom"]}>
      <Stack.Screen
        options={{
          title: workspace?.repoName ?? workspace?.cwd ?? "Session",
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
          {activeSession ? (
            <ChatComposer
              draft={draft}
              connected={connected}
              editable={!!client && connected}
              model={chatModel(activeSession)}
              onChangeDraft={setDraft}
              onSend={send}
              onOptions={() => openOptions("new")}
              onAttachments={() => openOptions("attachments")}
            />
          ) : (
            <Button label="New chat" onPress={() => openOptions("new")} disabled={!workspace} />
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
  },
});
