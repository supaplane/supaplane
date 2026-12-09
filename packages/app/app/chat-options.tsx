import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import {
  ProviderModelSchema,
  ProviderModeSchema,
  type ProviderModel,
  type ProviderMode,
} from "@echohello/protocol";
import { SafeAreaView } from "react-native-safe-area-context";

import { chatModel } from "../src/chat-model.js";
import { GlassSurface, useLiquidGlass } from "../src/components/glass-surface.js";
import { ModelIcon } from "../src/components/model-mark.js";
import { useConnectionStore } from "../src/state/connection-store.js";
import { useStartupRedirect } from "../src/use-startup-redirect.js";
import { colors, radius, spacing, typography } from "../src/theme.js";

type Catalog<T> = { status: "loading" | "error" | "managed" } | { status: "ready"; items: T[] };

type Section = "new" | "chats" | "attachments";

export default function ChatOptions() {
  useStartupRedirect();
  const router = useRouter();
  const { workspaceId, sessionId, section } = useLocalSearchParams<{
    workspaceId: string;
    sessionId: string;
    section: Section;
  }>();
  const [page, setPage] = useState<Section>(section === "attachments" ? "attachments" : "new");
  const [picker, setPicker] = useState<"model" | "mode" | null>(null);
  const [modelId, setModelId] = useState("");
  const [modeId, setModeId] = useState("");
  const [models, setModels] = useState<Catalog<ProviderModel>>({ status: "loading" });
  const [modes, setModes] = useState<Catalog<ProviderMode>>({ status: "loading" });
  const [requested, setRequested] = useState(false);
  const requestedRef = useRef(false);
  const glass = useLiquidGlass();
  const client = useConnectionStore((state) => state.client);
  const connected = useConnectionStore((state) => state.status === "connected");
  const workspace = useConnectionStore((state) => state.workspaces.get(workspaceId));
  const sessions = useConnectionStore((state) => state.sessions);
  const selectSession = useConnectionStore((state) => state.selectSession);
  const clearEvents = useConnectionStore((state) => state.clearEvents);
  const requestedSession = sessions.get(sessionId);
  const session = requestedSession?.workspaceId === workspaceId ? requestedSession : undefined;
  const providerId = session?.providerId ?? "claude";
  const provider = chatModel({ providerId });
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
    .sort((left, right) => right.startedAt - left.startedAt);
  const loadCatalog = page === "new" && connected;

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

  return (
    <SafeAreaView style={styles.sheet} edges={["left", "right", "bottom"]}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.header}>
          <Text accessibilityRole="header" style={typography.title}>
            {page === "attachments" ? "Attachments" : "Chat options"}
          </Text>
          <GlassSurface glass={glass}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close chat options"
              onPress={() => router.back()}
              style={({ pressed }) => [styles.close, pressed && styles.pressed]}
            >
              <Text accessible={false} style={styles.closeGlyph}>
                ×
              </Text>
            </Pressable>
          </GlassSurface>
        </View>
        {page === "attachments" ? (
          <View style={styles.group}>
            <Text style={styles.rowTitle}>Photos and files</Text>
            <Text style={typography.bodyMuted}>
              The connected daemon does not support sending attachments.
            </Text>
          </View>
        ) : (
          <>
            <View style={styles.tabs}>
              {(["new", "chats"] as const).map((tab) => (
                <Pressable
                  key={tab}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: page === tab }}
                  onPress={() => setPage(tab)}
                  style={[styles.tab, page === tab && styles.selected]}
                >
                  <Text style={styles.rowTitle}>{tab === "new" ? "New chat" : "Chats"}</Text>
                </Pressable>
              ))}
            </View>
            {page === "new" ? (
              <>
                <View style={styles.provider}>
                  <ModelIcon mark={provider.mark} />
                  <Text style={styles.rowTitle}>{provider.label}</Text>
                </View>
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
                    onToggle={() => setPicker(picker === "model" ? null : "model")}
                    onSelect={(id) => {
                      setModelId(id);
                      setPicker(null);
                    }}
                    connected={connected}
                  />
                  <OptionPicker
                    title="Mode"
                    selection={modeId}
                    open={connected && picker === "mode"}
                    catalog={canSelectMode ? modes : { status: "managed" }}
                    onToggle={() => setPicker(picker === "mode" ? null : "mode")}
                    onSelect={(id) => {
                      setModeId(id);
                      setPicker(null);
                    }}
                    connected={connected}
                  />
                  <View style={styles.row}>
                    <Text style={styles.rowTitle}>Thinking</Text>
                    <Text style={styles.rowValue}>
                      {model?.reasoning === false ? "Unavailable" : "Provider managed"}
                    </Text>
                  </View>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ disabled: requested || !workspace || !connected }}
                  disabled={requested || !workspace || !connected}
                  onPress={start}
                  style={({ pressed }) => [
                    styles.start,
                    (requested || !workspace || !connected || pressed) && styles.pressed,
                  ]}
                >
                  <Text style={styles.startText}>Start chat</Text>
                </Pressable>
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
                        router.back();
                      }}
                      style={({ pressed }) => [styles.row, pressed && styles.selected]}
                    >
                      <ModelIcon mark={identity.mark} />
                      <View style={styles.chatTitle}>
                        <Text style={styles.rowTitle}>{item.title ?? identity.label}</Text>
                        <Text style={typography.caption}>
                          {item.title
                            ? identity.label
                            : new Date(item.startedAt).toLocaleTimeString([], {
                                hour: "numeric",
                                minute: "2-digit",
                              })}
                        </Text>
                      </View>
                      {sessionId === item.sessionId ? <Text style={styles.check}>✓</Text> : null}
                    </Pressable>
                  );
                })}
                {session ? (
                  <>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ disabled: !connected }}
                      disabled={!connected}
                      onPress={() => {
                        if (!client || !connected) return;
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
}: {
  title: string;
  selection: string;
  open: boolean;
  onToggle: () => void;
  onSelect: (id: string) => void;
  catalog: Catalog<{ id: string; label: string; description?: string | undefined }>;
  connected: boolean;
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
        style={({ pressed }) => [styles.row, pressed && styles.selected]}
      >
        <Text style={styles.rowTitle}>{title}</Text>
        {connected && catalog.status === "loading" ? (
          <ActivityIndicator
            accessibilityLabel={`Loading ${title.toLowerCase()} choices`}
            color={colors.textMuted}
          />
        ) : (
          <Text style={styles.rowValue}>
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
  provider: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  close: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  closeGlyph: { color: colors.text, fontSize: 24 },
  tabs: {
    flexDirection: "row",
    backgroundColor: colors.surface,
    borderRadius: radius.pill,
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
  selected: { backgroundColor: colors.surfaceRaised },
  group: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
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
    borderRadius: radius.md,
  },
  rowTitle: { ...typography.body, fontWeight: "600", flexShrink: 1 },
  rowValue: { ...typography.bodyMuted, flexShrink: 1, textAlign: "right" },
  chatTitle: { flex: 1, gap: spacing.xs },
  check: { color: colors.accent },
  note: { ...typography.bodyMuted, padding: spacing.sm },
  choice: { marginLeft: spacing.md },
  start: {
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
    padding: spacing.sm,
  },
  startText: { ...typography.body, color: colors.textOnAccent, fontWeight: "600" },
  pressed: { opacity: 0.6 },
  stop: { ...typography.body, color: colors.dangerText },
});
