import { ProviderMark } from "../src/components/provider-mark.js";
import { providerBrand } from "@echohello/client";
import { useEffect, useRef, useState } from "react";
import Feather from "@expo/vector-icons/Feather";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import {
  ProviderModelSchema,
  ProviderModeSchema,
  type ProviderModel,
  type ProviderMode,
} from "@echohello/protocol";
import { SafeAreaView } from "react-native-safe-area-context";

import { chatModel } from "../src/chat-model.js";
import { Button } from "../src/components/Button.js";
import { GlassButton } from "../src/components/glass-button.js";
import { GlassSurface, useLiquidGlass } from "../src/components/glass-surface.js";
import { ModelIcon } from "../src/components/model-mark.js";
import { morphLayout } from "../src/morph-layout.js";
import { sessionNeedsAttention } from "../src/permission-prompt.js";
import { useConnectionStore } from "../src/state/connection-store.js";
import { useReduceMotion } from "../src/use-reduce-motion.js";
import { useStartupRedirect } from "../src/use-startup-redirect.js";
import { ACCESSIBILITY_FONT_SCALE, colors, radius, spacing, typography } from "../src/theme.js";

type Catalog<T> = { status: "loading" | "error" | "managed" } | { status: "ready"; items: T[] };

type Section = "new" | "chats" | "attachments";

const ICON_SIZE = 20;
const MODEL_ICON_SIZE = 18;
const LARGE_ICON_SIZE = 26;

export default function ChatOptions() {
  useStartupRedirect();
  const router = useRouter();
  const {
    workspaceId: initialWorkspaceId,
    sessionId,
    section,
    source,
  } = useLocalSearchParams<{
    workspaceId?: string;
    sessionId?: string;
    section: Section;
    source?: "dock";
  }>();
  const [pickedWorkspaceId, setPickedWorkspaceId] = useState("");
  const workspaceId = pickedWorkspaceId || (initialWorkspaceId ?? "");
  const fromDock = source === "dock";
  const [page, setPage] = useState<Section>(section ?? "new");
  const [picker, setPicker] = useState<"model" | "mode" | null>(null);
  const [modelId, setModelId] = useState("");
  const [modeId, setModeId] = useState("");
  const [models, setModels] = useState<Catalog<ProviderModel>>({ status: "loading" });
  const [modes, setModes] = useState<Catalog<ProviderMode>>({ status: "loading" });
  const [requested, setRequested] = useState(false);
  const requestedRef = useRef(false);
  const glass = useLiquidGlass();
  const reduceMotion = useReduceMotion();
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale >= ACCESSIBILITY_FONT_SCALE;
  const client = useConnectionStore((state) => state.client);
  const connected = useConnectionStore((state) => state.status === "connected");
  const workspaces = useConnectionStore((state) => state.workspaces);
  const workspace = workspaces.get(workspaceId);
  const sessions = useConnectionStore((state) => state.sessions);
  const selectSession = useConnectionStore((state) => state.selectSession);
  const clearEvents = useConnectionStore((state) => state.clearEvents);
  const pauseQueuedPrompt = useConnectionStore((state) => state.pauseQueuedPrompt);
  const requestedSession = sessions.get(sessionId ?? "");
  const session = requestedSession?.workspaceId === workspaceId ? requestedSession : undefined;
  const activeSession = fromDock ? sessions.get(workspace?.activeSessionId ?? "") : undefined;
  const hostProvider = fromDock ? client?.helloAck?.capabilities.providers[0] : undefined;
  const providerId = session?.providerId ?? activeSession?.providerId ?? hostProvider ?? "claude";
  const provider = providerBrand(providerId);
  // OpenCode advertises modes but its adapter does not apply the mode when starting a session.
  const canSelectMode = providerId === "claude";
  const model =
    models.status === "ready" ? models.items.find((item) => item.id === modelId) : undefined;
  const mode =
    canSelectMode && modes.status === "ready"
      ? modes.items.find((item) => item.id === modeId)
      : undefined;
  const visibleSessions = Array.from(sessions.values())
    .filter((item) => item.workspaceId === workspaceId)
    .sort((left, right) => right.updatedAt - left.updatedAt);
  const chooseWorkspace = fromDock && !workspace;
  const loadCatalog = page === "new" && connected && !chooseWorkspace;

  useEffect(() => {
    if (!client || !loadCatalog) return;
    let active = true;
    const readModels = async (): Promise<void> => {
      try {
        const result = await client.rpc<{ providerId: string }, { models?: unknown }>(
          "provider.models",
          { providerId },
        );
        const items = ProviderModelSchema.array().parse(result.models);
        if (active) setModels({ status: "ready", items });
      } catch {
        if (active) setModels({ status: "error" });
      }
    };
    const readModes = async (): Promise<void> => {
      try {
        const result = await client.rpc<{ providerId: string }, { modes?: unknown }>(
          "provider.modes",
          { providerId },
        );
        const items = ProviderModeSchema.array().parse(result.modes);
        if (active) setModes({ status: "ready", items });
      } catch {
        if (active) setModes({ status: "error" });
      }
    };
    void readModels();
    if (canSelectMode) void readModes();
    return () => {
      active = false;
    };
  }, [canSelectMode, client, loadCatalog, providerId]);

  const start = (): void => {
    if (!client || !connected || !workspace || requestedRef.current) return;
    requestedRef.current = true;
    client.sendCommand({
      type: "session.start",
      workspaceId: workspace.workspaceId,
      providerId,
      ...(model && { modelId: model.id }),
      ...(mode && { modeId: mode.id }),
    });
    setRequested(true);
    setPage("chats");
  };

  const showPicker = (next: typeof picker): void => {
    morphLayout(reduceMotion);
    setPicker(next === picker ? null : next);
  };

  return (
    <SafeAreaView style={styles.sheet} edges={["left", "right", "bottom"]}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.header}>
          <Text accessibilityRole="header" maxFontSizeMultiplier={2} style={styles.title}>
            {page === "attachments"
              ? "Attachments"
              : page === "chats"
                ? "Chat history"
                : fromDock
                  ? "New chat"
                  : "Chat options"}
          </Text>
          <GlassButton
            glass={glass}
            accessibilityLabel="Close chat options"
            onPress={() => router.back()}
            contentStyle={styles.close}
          >
            <Feather
              accessible={false}
              allowFontScaling={false}
              name="x"
              size={largeText ? LARGE_ICON_SIZE : ICON_SIZE}
              color={colors.text}
            />
          </GlassButton>
        </View>
        {chooseWorkspace ? (
          <View style={styles.group}>
            <Text style={styles.note}>Choose a workspace</Text>
            {[...workspaces.values()]
              .sort((left, right) => left.cwd.localeCompare(right.cwd))
              .map((option) => (
                <Pressable
                  key={option.workspaceId}
                  accessibilityRole="button"
                  onPress={() => setPickedWorkspaceId(option.workspaceId)}
                  style={({ pressed }) => [styles.row, pressed && styles.selected]}
                >
                  <View style={styles.chatTitle}>
                    <Text style={styles.rowTitle}>{option.repoName ?? option.cwd}</Text>
                    <Text style={typography.caption} numberOfLines={largeText ? 0 : 1}>
                      {option.branch ?? option.cwd}
                    </Text>
                  </View>
                </Pressable>
              ))}
            {workspaces.size === 0 ? (
              <Text style={styles.note}>No workspaces are available.</Text>
            ) : null}
          </View>
        ) : page === "attachments" ? (
          <View style={styles.group}>
            <Text style={styles.rowTitle}>Photos and files</Text>
            <Text style={typography.bodyMuted}>
              File and photo sending is unavailable. You can paste text into your draft.
            </Text>
          </View>
        ) : (
          <>
            <GlassSurface glass={glass} cornerRadius={radius.pill} style={styles.tabs}>
              {(["new", "chats"] as const).map((tab) => (
                <Pressable
                  key={tab}
                  accessibilityRole="button"
                  accessibilityShowsLargeContentViewer
                  accessibilityLargeContentTitle={tab === "new" ? "New chat" : "History"}
                  accessibilityState={{ selected: page === tab }}
                  onPress={() => setPage(tab)}
                  style={[styles.tab, page === tab && styles.selected]}
                >
                  <Text style={styles.tabLabel} maxFontSizeMultiplier={1.65}>
                    {tab === "new" ? "New chat" : "History"}
                  </Text>
                </Pressable>
              ))}
            </GlassSurface>
            {page === "new" ? (
              <>
                <View style={styles.provider}>
                  <ProviderMark id={providerId} size={largeText ? LARGE_ICON_SIZE : 18} />
                  <Text style={styles.rowTitle}>{provider.label}</Text>
                </View>
                {fromDock && workspace ? (
                  <Text style={typography.caption}>{workspace.repoName ?? workspace.cwd}</Text>
                ) : null}
                {session ? (
                  <Text style={typography.bodyMuted}>
                    Model and mode apply to a new chat. This chat keeps its settings.
                  </Text>
                ) : null}
                {!connected ? (
                  <Text style={typography.bodyMuted}>Reconnect to load chat options.</Text>
                ) : null}
                <View style={styles.group}>
                  <OptionPicker
                    title="Model"
                    selection={modelId}
                    open={connected && picker === "model"}
                    catalog={models}
                    onToggle={() => showPicker("model")}
                    onSelect={(id) => {
                      setModelId(id);
                      showPicker(null);
                    }}
                    connected={connected}
                    largeText={largeText}
                  />
                  <OptionPicker
                    title="Mode"
                    selection={modeId}
                    open={connected && picker === "mode"}
                    catalog={canSelectMode ? modes : { status: "managed" }}
                    onToggle={() => showPicker("mode")}
                    onSelect={(id) => {
                      setModeId(id);
                      showPicker(null);
                    }}
                    connected={connected}
                    largeText={largeText}
                  />
                  <View style={[styles.row, largeText && styles.stackedRow]}>
                    <Text style={styles.rowTitle}>Thinking</Text>
                    <Text style={[styles.rowValue, largeText && styles.stackedValue]}>
                      {model?.reasoning === false ? "Unavailable" : "Provider managed"}
                    </Text>
                  </View>
                </View>
                <Button
                  label="Start chat"
                  disabled={requested || !workspace || !connected}
                  onPress={start}
                />
              </>
            ) : (
              <View style={styles.group}>
                {requested ? (
                  <Text accessibilityLiveRegion="polite" style={styles.note}>
                    Chat requested. Open it here when the daemon adds it.
                  </Text>
                ) : null}
                {visibleSessions.length === 0 ? (
                  <Text style={styles.note}>No chats in this workspace.</Text>
                ) : null}
                {visibleSessions.map((item) => {
                  const identity = chatModel(item);
                  return (
                    <Pressable
                      key={item.sessionId}
                      accessibilityRole="button"
                      accessibilityState={{ selected: sessionId === item.sessionId }}
                      onPress={() => {
                        selectSession(workspaceId, item.sessionId);
                        if (fromDock) {
                          router.replace({
                            pathname: "/session/[id]",
                            params: { id: workspaceId },
                          });
                        } else {
                          router.back();
                        }
                      }}
                      style={({ pressed }) => [styles.row, pressed && styles.selected]}
                    >
                      <ModelIcon
                        mark={identity.mark}
                        size={largeText ? LARGE_ICON_SIZE : MODEL_ICON_SIZE}
                      />
                      <View style={styles.chatTitle}>
                        <Text style={styles.rowTitle} numberOfLines={largeText ? 0 : 1}>
                          {item.title ?? identity.label}
                        </Text>
                        <Text style={typography.caption} numberOfLines={largeText ? 0 : 1}>
                          {sessionNeedsAttention(item.status)
                            ? "Needs approval"
                            : item.status === "running"
                              ? "Working"
                              : identity.label}
                          {" · "}
                          {new Date(item.updatedAt).toLocaleDateString([], {
                            month: "short",
                            day: "numeric",
                          })}
                        </Text>
                      </View>
                      {sessionId === item.sessionId ? <Text style={styles.check}>✓</Text> : null}
                    </Pressable>
                  );
                })}
                <Pressable
                  accessibilityRole="button"
                  onPress={() => router.dismissTo("/sessions")}
                  style={styles.row}
                >
                  <Text style={styles.rowTitle}>All sessions</Text>
                </Pressable>
                {session ? (
                  <>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ disabled: !connected }}
                      disabled={!connected}
                      onPress={() => {
                        if (!client || !connected) return;
                        pauseQueuedPrompt(session.sessionId);
                        client.sendCommand({ type: "session.abort", sessionId: session.sessionId });
                        router.back();
                      }}
                      style={styles.row}
                    >
                      <Text style={connected ? styles.stop : typography.caption}>
                        Stop current chat
                      </Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => {
                        clearEvents(session.sessionId);
                        router.back();
                      }}
                      style={styles.row}
                    >
                      <Text style={styles.rowTitle}>Clear transcript</Text>
                    </Pressable>
                  </>
                ) : null}
              </View>
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function OptionPicker({
  title,
  selection,
  open,
  onToggle,
  onSelect,
  catalog,
  connected,
  largeText,
}: {
  title: string;
  selection: string;
  open: boolean;
  onToggle: () => void;
  onSelect: (id: string) => void;
  catalog: Catalog<{ id: string; label: string; description?: string | undefined }>;
  connected: boolean;
  largeText: boolean;
}) {
  const items = catalog.status === "ready" ? catalog.items : [];
  const defaultLabel = catalog.status === "managed" ? "Provider managed" : "Provider default";
  const label = items.find((item) => item.id === selection)?.label ?? defaultLabel;
  const available = connected && items.length > 0;
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open, disabled: !available }}
        disabled={!available}
        onPress={onToggle}
        style={({ pressed }) => [
          styles.row,
          largeText && styles.stackedRow,
          (open || pressed) && styles.selected,
        ]}
      >
        <Text style={styles.rowTitle}>{title}</Text>
        {connected && catalog.status === "loading" ? (
          <ActivityIndicator
            accessibilityLabel={`Loading ${title.toLowerCase()} choices`}
            color={colors.textMuted}
          />
        ) : (
          <Text style={[styles.rowValue, largeText && styles.stackedValue]}>
            {connected && catalog.status === "error" ? "Could not load choices" : label}
          </Text>
        )}
      </Pressable>
      {open
        ? [{ id: "", label: "Provider default" }, ...items].map((item) => (
            <Pressable
              key={item.id}
              accessibilityRole="radio"
              accessibilityState={{ checked: selection === item.id }}
              onPress={() => onSelect(item.id)}
              style={({ pressed }) => [styles.row, styles.choice, pressed && styles.selected]}
            >
              <View style={styles.chatTitle}>
                <Text style={styles.rowTitle}>{item.label}</Text>
                {item.description ? (
                  <Text style={typography.caption}>{item.description}</Text>
                ) : null}
              </View>
              {selection === item.id ? <Text style={styles.check}>✓</Text> : null}
            </Pressable>
          ))
        : null}
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.lg, paddingTop: spacing.xl, gap: spacing.md },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  title: { ...typography.title, flexShrink: 1 },
  provider: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  close: { width: 44, height: 44 },
  tabs: {
    flexDirection: "row",
    padding: spacing.xs,
    gap: spacing.xs,
  },
  tab: {
    flex: 1,
    minHeight: 44,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: radius.pill,
    padding: spacing.sm,
  },
  tabLabel: { ...typography.body, fontWeight: "600", textAlign: "center" },
  selected: { backgroundColor: colors.surfaceRaised },
  group: {
    backgroundColor: colors.surface,
    borderRadius: spacing.xl,
    padding: spacing.sm,
    gap: spacing.xs,
  },
  row: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.md,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: spacing.lg,
  },
  rowTitle: { ...typography.body, fontWeight: "600", flexShrink: 1 },
  rowValue: { ...typography.bodyMuted, flexShrink: 1, textAlign: "right" },
  stackedRow: { flexDirection: "column", alignItems: "flex-start", gap: spacing.xs },
  stackedValue: { textAlign: "left" },
  chatTitle: { flex: 1, gap: spacing.xs },
  check: { color: colors.accent },
  note: { ...typography.bodyMuted, padding: spacing.sm },
  choice: { marginLeft: spacing.md },
  stop: { ...typography.body, color: colors.dangerText },
});
