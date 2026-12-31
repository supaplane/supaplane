import { useEffect, useMemo, useState } from "react";
import {
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import Feather from "@expo/vector-icons/Feather";
import type { AgentEvent, SessionStatus } from "@echohello/protocol";

import { ConnectionBanner } from "../../src/components/ConnectionBanner.js";
import { Button } from "../../src/components/Button.js";
import { ChatComposer } from "../../src/components/chat-composer.js";
import { ChatThread } from "../../src/components/chat-thread.js";
import { GlassSurface, useLiquidGlass } from "../../src/components/glass-surface.js";
import { GlassButton } from "../../src/components/glass-button.js";
import { PermissionPrompt } from "../../src/components/PermissionPrompt.js";
import { canSendFollowUp, turnInProgress } from "../../src/chat-follow-up.js";
import { chatModel } from "../../src/chat-model.js";
import { chatTranscript, toolDiff, type LocalPrompt } from "../../src/chat-transcript.js";
import {
  pendingPermission,
  permissionResolveCommand,
  type PermissionDecisionName,
} from "../../src/permission-prompt.js";
import { useConnectionStore } from "../../src/state/connection-store.js";
import { fleetActionKey, type FleetAction } from "../../src/fleet-control.js";
import { useStartupRedirect } from "../../src/use-startup-redirect.js";
import { ACCESSIBILITY_FONT_SCALE, colors, radius, spacing, typography } from "../../src/theme.js";

const EMPTY_EVENTS: readonly AgentEvent[] = [];
const EMPTY_PROMPTS: readonly LocalPrompt[] = [];
const suggestions = [
  { label: "Continue", icon: "play", prompt: "Continue from where you left off." },
  {
    label: "Review changes",
    icon: "git-pull-request",
    prompt: "Review the current changes and flag anything that needs attention.",
  },
  {
    label: "Resolve conflicts",
    icon: "git-merge",
    prompt: "Check for merge conflicts and resolve any you find.",
  },
] as const;

const statusLabels: Record<SessionStatus, string> = {
  idle: "Ready",
  running: "Working",
  waiting: "Waiting",
  paused: "Paused",
  error: "Error",
  done: "Done",
};

const FLEET_ACTION_ORDER: readonly FleetAction[] = ["steer", "interrupt", "review", "stop"];

export default function SessionScreen() {
  useStartupRedirect();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const glass = useLiquidGlass();
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale >= ACCESSIBILITY_FONT_SCALE;
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener(
      Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow",
      () => setKeyboardOpen(true),
    );
    const hide = Keyboard.addListener(
      Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide",
      () => setKeyboardOpen(false),
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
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
  const selectSession = useConnectionStore((s) => s.selectSession);
  const submitPrompt = useConnectionStore((s) => s.submitPrompt);
  const steerPrompt = useConnectionStore((s) => s.steerPrompt);
  const interruptWorker = useConnectionStore((s) => s.interruptWorker);
  const stopWorker = useConnectionStore((s) => s.stopWorker);
  const steerWorker = useConnectionStore((s) => s.steerWorker);
  const requestReview = useConnectionStore((s) => s.requestReview);
  const fleetPending = useConnectionStore((s) => s.fleetPending);
  const fleetErrors = useConnectionStore((s) => s.fleetErrors);
  const clearFleetError = useConnectionStore((s) => s.clearFleetError);
  const [steerDrafts, setSteerDrafts] = useState<Record<string, string>>({});
  const updateDraft = useConnectionStore((s) => s.updateDraft);
  const sendQueuedPrompt = useConnectionStore((s) => s.sendQueuedPrompt);
  const cancelQueuedPrompt = useConnectionStore((s) => s.cancelQueuedPrompt);
  const status = useConnectionStore((s) => s.status);
  const [fleetOpen, setFleetOpen] = useState(false);

  const selectedSessionId = useConnectionStore(
    (s) => s.selectedSessions.get(workspaceId) ?? workspace?.activeSessionId ?? null,
  );
  const activeSession =
    (selectedSessionId ? sessions.get(selectedSessionId) : undefined) ??
    Array.from(sessions.values()).find((session) => session.workspaceId === workspaceId) ??
    null;
  const activeSessionId = activeSession?.sessionId ?? null;
  const projectId = activeSession?.projectId ?? workspace?.projectId;
  const fleetMembers = useMemo(
    () =>
      projectId
        ? Array.from(sessions.values()).filter(
            (s) =>
              s.projectId === projectId &&
              (s.role === "worker" || s.role === "reviewer" || s.role === "coordinator"),
          )
        : [],
    [projectId, sessions],
  );
  const showFleetControl =
    activeSession?.role === "coordinator" ||
    fleetMembers.some((member) => member.role === "worker" || member.role === "reviewer");
  const connected = status === "connected";
  const model = activeSession ? chatModel(activeSession) : null;
  const sessionStatus = activeSession?.status ?? "idle";
  const events = useConnectionStore(
    (s) => (activeSessionId ? s.events.get(activeSessionId) : undefined) ?? EMPTY_EVENTS,
  );
  const prompts = useConnectionStore(
    (s) => (activeSessionId ? s.localPrompts.get(activeSessionId) : undefined) ?? EMPTY_PROMPTS,
  );
  const queued = useConnectionStore((s) =>
    activeSessionId ? s.queuedFollowUps.get(activeSessionId) : undefined,
  );
  const sending = useConnectionStore((s) => !!activeSessionId && s.sending.has(activeSessionId));
  const hasDiff = useMemo(
    () => chatTranscript(events).some((item) => item.kind === "tool" && !!toolDiff(item)),
    [events],
  );

  const [sentRequestIds, setSentRequestIds] = useState<Set<string>>(() => new Set());
  const draft = useConnectionStore((s) =>
    activeSessionId ? (s.drafts.get(activeSessionId) ?? "") : "",
  );
  const pending = useMemo(
    () => pendingPermission(events, activeSession?.status ?? null),
    [events, activeSession?.status],
  );
  const hasDecided = pending !== null && sentRequestIds.has(pending.requestId);

  const setDraft = (value: string): void => {
    if (activeSessionId) updateDraft(activeSessionId, value);
  };

  const send = (): void => {
    const prompt = draft.trim();
    if (!activeSessionId || !prompt) return;
    if (submitPrompt(activeSessionId, prompt)) setDraft("");
  };

  const steer = (): void => {
    if (activeSessionId && steerPrompt(activeSessionId, draft.trim())) return;
    Alert.alert("Steering unavailable", "You can queue this draft for after the current turn.");
  };

  const memberFleetAction = (sessionId: string): FleetAction | null =>
    FLEET_ACTION_ORDER.find((action) => fleetPending.has(fleetActionKey(action, sessionId))) ??
    null;

  const submitFleetSteer = async (sessionId: string): Promise<void> => {
    const text = steerDrafts[sessionId] ?? "";
    await steerWorker(sessionId, text);
    const failed = useConnectionStore.getState().fleetErrors.has(sessionId);
    if (text.trim() && !failed) setSteerDrafts((current) => ({ ...current, [sessionId]: "" }));
  };

  const openOptions = (section: "new" | "attachments" | "chats"): void => {
    Keyboard.dismiss();
    router.push({
      pathname: "/chat-options",
      params: { workspaceId, sessionId: activeSessionId ?? "", section },
    });
  };

  const openActivity = (itemKey: string): void => {
    if (!activeSessionId) return;
    Keyboard.dismiss();
    router.push({
      pathname: "/chat-activity",
      params: { workspaceId, sessionId: activeSessionId, itemKey },
    });
  };

  const decide = (decision: PermissionDecisionName): void => {
    if (!client || !connected || pending === null || hasDecided) return;
    const { requestId } = pending;
    try {
      client.sendCommand(permissionResolveCommand(requestId, decision));
    } catch {
      return;
    }
    setSentRequestIds((previous) => new Set(previous).add(requestId));
  };

  const approval = pending ? (
    <PermissionPrompt
      pending={pending}
      disabled={!client || !connected || hasDecided}
      onDecide={decide}
      inline={largeText}
    />
  ) : null;

  return (
    <SafeAreaView style={styles.root} edges={["top", "left", "right"]}>
      <Stack.Screen options={{ headerShown: false }} />
      {connected ? null : <ConnectionBanner />}
      <View style={styles.header}>
        <GlassButton
          glass={glass}
          accessibilityLabel="Chat history"
          onPress={() => openOptions("chats")}
          contentStyle={styles.navButton}
        >
          <Feather accessible={false} name="menu" size={19} color={colors.text} />
        </GlassButton>
        <View style={styles.contextCopy}>
          <Text
            accessibilityRole="header"
            style={styles.chatTitle}
            numberOfLines={largeText ? 2 : 1}
            maxFontSizeMultiplier={2}
          >
            {activeSession?.title ?? workspace?.repoName ?? "Chat"}
          </Text>
          <View style={styles.metadata}>
            {workspace?.branch ? (
              <View style={styles.branch}>
                <Feather accessible={false} name="git-branch" size={12} color={colors.textMuted} />
                <Text style={styles.branchLabel} numberOfLines={1} maxFontSizeMultiplier={2}>
                  {workspace.branch}
                </Text>
              </View>
            ) : null}
            <View
              style={[
                styles.statusDot,
                (sessionStatus === "running" || sessionStatus === "waiting") && styles.liveDot,
                sessionStatus === "error" && styles.errorDot,
              ]}
            />
            <Text style={typography.caption} maxFontSizeMultiplier={2}>
              {statusLabels[sessionStatus]}
            </Text>
          </View>
        </View>
        <GlassSurface glass={glass} cornerRadius={radius.pill} style={styles.headerActions}>
          {showFleetControl ? (
            <NavButton
              label="Open coordinator fleet"
              icon="layers"
              onPress={() => setFleetOpen(true)}
            />
          ) : null}
          {hasDiff ? (
            <NavButton
              label="View file diffs"
              icon="git-pull-request"
              onPress={() => openActivity("changes")}
            />
          ) : null}
          <NavButton label="New chat" icon="edit" onPress={() => openOptions("new")} />
        </GlassSurface>
      </View>
      {activeSession && !keyboardOpen ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.suggestions}
          contentContainerStyle={styles.suggestionsContent}
          keyboardShouldPersistTaps="handled"
        >
          {suggestions.map((suggestion) => (
            <GlassButton
              key={suggestion.label}
              glass={glass}
              accessibilityHint="Adds a suggested prompt to the draft"
              onPress={() =>
                setDraft(
                  draft.trim() ? `${draft.trimEnd()}\n\n${suggestion.prompt}` : suggestion.prompt,
                )
              }
              contentStyle={styles.suggestion}
            >
              <Feather
                accessible={false}
                name={suggestion.icon}
                size={14}
                color={colors.textMuted}
              />
              <Text style={styles.suggestionLabel} maxFontSizeMultiplier={2}>
                {suggestion.label}
              </Text>
            </GlassButton>
          ))}
        </ScrollView>
      ) : null}

      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={styles.flex}
      >
        <ChatThread
          key={activeSessionId ?? workspaceId}
          events={events}
          prompts={prompts}
          model={model}
          status={sessionStatus}
          pendingRequestId={pending?.requestId}
          footer={largeText ? approval : null}
          onInspect={openActivity}
        />

        {largeText ? null : approval}

        {activeSessionId && queued ? (
          <View style={styles.queue}>
            <Feather accessible={false} name="layers" size={16} color={colors.accent} />
            <View style={styles.queueCopy}>
              <Text style={styles.suggestionLabel}>
                {queued.automatic && turnInProgress(sessionStatus)
                  ? "Queued for next turn"
                  : "Queued message"}
              </Text>
              <Text style={typography.caption} numberOfLines={1}>
                {queued.text}
              </Text>
            </View>
            {connected && canSendFollowUp(sessionStatus) && !sending ? (
              <NavButton
                label="Send queued message"
                icon="arrow-up"
                onPress={() => sendQueuedPrompt(activeSessionId)}
              />
            ) : null}
            <NavButton
              label="Cancel queued message"
              icon="x"
              onPress={() => {
                if (!draft.trim()) setDraft(queued.text);
                cancelQueuedPrompt(activeSessionId);
              }}
            />
          </View>
        ) : null}

        <View
          style={[
            styles.composer,
            { paddingBottom: keyboardOpen ? spacing.sm : Math.max(insets.bottom, spacing.md) },
          ]}
        >
          {model ? (
            <ChatComposer
              draft={draft}
              connected={connected}
              canSend={connected && !queued && !sending && sessionStatus !== "paused"}
              queueMode={turnInProgress(sessionStatus)}
              canSteer={activeSession?.canSteer === true && sessionStatus === "running"}
              model={model}
              onChangeDraft={setDraft}
              onSend={send}
              onSteer={steer}
              onOptions={() => openOptions("new")}
              onAttachments={() => openOptions("attachments")}
            />
          ) : (
            <Button label="New chat" onPress={() => openOptions("new")} disabled={!workspace} />
          )}
        </View>
      </KeyboardAvoidingView>
      <Modal
        visible={fleetOpen}
        animationType="slide"
        transparent
        onRequestClose={() => setFleetOpen(false)}
      >
        <View style={styles.fleetBackdrop}>
          <View style={styles.fleetDrawer}>
            <View style={styles.fleetHeader}>
              <Text accessibilityRole="header" style={styles.chatTitle}>
                Project Fleet
              </Text>
              <NavButton label="Close fleet" icon="x" onPress={() => setFleetOpen(false)} />
            </View>
            <ScrollView contentContainerStyle={styles.fleetBody}>
              {fleetMembers.map((member) => {
                const busy = memberFleetAction(member.sessionId);
                const fleetError = fleetErrors.get(member.sessionId) ?? null;
                const steerDraft = steerDrafts[member.sessionId] ?? "";
                return (
                  <View key={member.sessionId} style={styles.fleetCard}>
                    <Pressable
                      onPress={() => {
                        setFleetOpen(false);
                        selectSession(member.workspaceId, member.sessionId);
                        router.replace({
                          pathname: "/session/[id]",
                          params: { id: member.workspaceId },
                        });
                      }}
                    >
                      <Text style={styles.fleetTitle}>
                        {member.title ?? member.sessionId} ({member.role ?? "session"})
                      </Text>
                      <Text style={typography.caption}>
                        {member.providerId} · {statusLabels[member.status]}
                        {member.ownership?.branch && member.ownership.branch !== "HEAD"
                          ? ` · ${member.ownership.branch}`
                          : ""}
                      </Text>
                      {member.latestReport ? (
                        <Text style={styles.fleetReport} numberOfLines={2}>
                          {member.latestReport.kind}: {member.latestReport.summary}
                        </Text>
                      ) : null}
                    </Pressable>
                    {member.role !== "coordinator" ? (
                      <View style={styles.fleetActions}>
                        {member.status === "running" ? (
                          <Button
                            label={busy === "interrupt" ? "Interrupting…" : "Interrupt"}
                            variant="secondary"
                            disabled={busy !== null || !connected}
                            loading={busy === "interrupt"}
                            onPress={() => void interruptWorker(member.sessionId)}
                          />
                        ) : null}
                        {member.role === "worker" ? (
                          <Button
                            label={busy === "review" ? "Requesting…" : "Review"}
                            variant="secondary"
                            disabled={busy !== null || !connected}
                            loading={busy === "review"}
                            onPress={() =>
                              void requestReview(
                                member.sessionId,
                                activeSession?.providerId ?? member.providerId,
                              )
                            }
                          />
                        ) : null}
                        {member.status !== "done" ? (
                          <Button
                            label={busy === "stop" ? "Stopping…" : "Stop"}
                            variant="secondary"
                            disabled={busy !== null || !connected}
                            loading={busy === "stop"}
                            onPress={() => void stopWorker(member.sessionId)}
                          />
                        ) : null}
                      </View>
                    ) : null}
                    {member.role !== "coordinator" ? (
                      <View style={styles.fleetSteer}>
                        <TextInput
                          accessibilityLabel={`Steer ${member.title ?? member.sessionId}`}
                          placeholder="Message this session"
                          placeholderTextColor={colors.textMuted}
                          value={steerDraft}
                          editable={busy === null && connected}
                          returnKeyType="send"
                          onSubmitEditing={() => void submitFleetSteer(member.sessionId)}
                          onChangeText={(value) =>
                            setSteerDrafts((current) => ({ ...current, [member.sessionId]: value }))
                          }
                          style={styles.fleetSteerInput}
                        />
                        <Button
                          label={busy === "steer" ? "Steering…" : "Steer"}
                          variant="secondary"
                          disabled={busy !== null || !connected || !steerDraft.trim()}
                          loading={busy === "steer"}
                          onPress={() => void submitFleetSteer(member.sessionId)}
                        />
                      </View>
                    ) : null}
                    {fleetError ? (
                      <View style={styles.fleetErrorRow}>
                        <Text accessibilityRole="alert" style={styles.fleetError} numberOfLines={3}>
                          {fleetError}
                        </Text>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Dismiss error for ${member.title ?? member.sessionId}`}
                          hitSlop={8}
                          onPress={() => clearFleetError(member.sessionId)}
                          style={({ pressed }) => [
                            styles.fleetErrorDismiss,
                            pressed && styles.pressed,
                          ]}
                        >
                          <Feather accessible={false} name="x" size={14} color={colors.textMuted} />
                        </Pressable>
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function NavButton({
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
      style={({ pressed }) => [styles.navButton, pressed && styles.pressed]}
    >
      <Feather accessible={false} name={icon} size={19} color={colors.text} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xs,
  },
  headerActions: { flexDirection: "row", paddingHorizontal: spacing.xs },
  navButton: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: { opacity: 0.72 },
  contextCopy: { flex: 1, minWidth: 0, gap: 2 },
  chatTitle: { ...typography.body, fontSize: 16, fontWeight: "700" },
  branch: { flexDirection: "row", alignItems: "center", gap: spacing.xs, flexShrink: 1 },
  branchLabel: { ...typography.caption, flexShrink: 1 },
  metadata: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  statusDot: { width: 6, height: 6, borderRadius: radius.pill, backgroundColor: colors.textMuted },
  liveDot: { backgroundColor: colors.accent },
  errorDot: { backgroundColor: colors.dangerText },
  suggestions: { flexGrow: 0 },
  suggestionsContent: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    gap: spacing.xs,
  },
  suggestion: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  suggestionLabel: { ...typography.caption, color: colors.textSecondary, fontWeight: "600" },
  queue: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: spacing.xl,
    marginHorizontal: spacing.lg,
    paddingLeft: spacing.md,
  },
  queueCopy: { flex: 1, minWidth: 0, gap: 2 },
  composer: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  fleetBackdrop: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(0,0,0,0.45)",
  },
  fleetDrawer: {
    maxHeight: "72%",
    backgroundColor: colors.bg,
    borderTopLeftRadius: spacing.xl,
    borderTopRightRadius: spacing.xl,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.xl,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  fleetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: spacing.sm,
  },
  fleetBody: { gap: spacing.sm, paddingBottom: spacing.lg },
  fleetCard: {
    backgroundColor: colors.surface,
    borderRadius: spacing.lg,
    padding: spacing.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    gap: spacing.xs,
  },
  fleetTitle: { ...typography.body, fontWeight: "600" },
  fleetReport: { ...typography.caption, color: colors.textSecondary, marginTop: 2 },
  fleetActions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, marginTop: spacing.xs },
  fleetSteer: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    marginTop: spacing.xs,
  },
  fleetSteerInput: {
    flex: 1,
    minHeight: 44,
    backgroundColor: colors.surfaceInset,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderControl,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    color: colors.text,
    fontSize: 15,
  },
  fleetErrorRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.xs,
    marginTop: spacing.xs,
  },
  fleetError: { ...typography.caption, color: colors.dangerText, flex: 1 },
  fleetErrorDismiss: {
    width: 28,
    height: 28,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
});
