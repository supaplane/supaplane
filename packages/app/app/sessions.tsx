import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { Stack, useNavigationContainerRef, useRouter } from "expo-router";

import { ConnectionBanner } from "../src/components/ConnectionBanner.js";
import { Button } from "../src/components/Button.js";
import { SessionDock, type DockDestination } from "../src/components/session-dock.js";
import { SessionListRow, SessionListSeparator } from "../src/components/session-list-row.js";
import { morphLayout } from "../src/morph-layout.js";
import { sessionRows, type SessionRow } from "../src/session-search.js";
import { reconnectsToSavedHost } from "../src/saved-host.js";
import { navigationTarget } from "../src/startup-route.js";
import { useConnectionStore } from "../src/state/connection-store.js";
import { loadDockIconsOnly, saveDockIconsOnly } from "../src/storage.js";
import { ACCESSIBILITY_FONT_SCALE, colors, spacing, typography } from "../src/theme.js";
import { useReduceMotion } from "../src/use-reduce-motion.js";
import { emptyWorkspaceNextStep } from "../src/workspace-list-copy.js";

const INITIAL_DOCK_HEIGHT = 56;

export default function SessionsScreen() {
  const router = useRouter();
  const navigation = useNavigationContainerRef();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale >= ACCESSIBILITY_FONT_SCALE;
  const status = useConnectionStore((s) => s.status);
  const workspaces = useConnectionStore((s) => s.workspaces);
  const sessions = useConnectionStore((s) => s.sessions);
  const connect = useConnectionStore((s) => s.connect);
  const saved = useConnectionStore((s) => s.saved);
  const endpoint = useConnectionStore((s) => s.endpoint);
  const serverLabel = useConnectionStore((s) => s.serverLabel);
  const selectSession = useConnectionStore((s) => s.selectSession);
  const forget = useConnectionStore((s) => s.forget);
  const [destination, setDestination] = useState<DockDestination>("sessions");
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [dockHeight, setDockHeight] = useState(INITIAL_DOCK_HEIGHT);
  const [iconsOnly, setIconsOnly] = useState<boolean | null>(null);
  const [savingDock, setSavingDock] = useState(false);
  const dockWritePending = useRef(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const list = useRef<FlatList<SessionRow>>(null);
  const bottomInset = keyboardOpen ? spacing.sm : Math.max(insets.bottom, spacing.lg);
  const listBottom = dockHeight + bottomInset + spacing.lg;
  const listStyle = [styles.fill, largeText && { marginBottom: listBottom }];
  const listPadding = largeText ? spacing.sm : listBottom;

  useEffect(() => {
    let active = true;
    const readDock = async (): Promise<void> => {
      try {
        const savedIconsOnly = await loadDockIconsOnly();
        if (active) setIconsOnly(savedIconsOnly);
      } catch {
        if (active) setIconsOnly(false);
      }
    };
    void readDock();
    return () => {
      active = false;
    };
  }, []);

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

  useEffect(() => {
    const sync = (): void => {
      if (reconnectsToSavedHost(status, saved)) {
        void connect({ endpoint: saved.endpoint, label: saved.label });
        return;
      }
      const href = navigationTarget("/sessions", status, navigation.isReady());
      if (!href) return;
      router.replace(href);
    };

    if (!navigation.isReady()) return navigation.addListener("ready", sync);
    sync();
  }, [status, saved, connect, router, navigation]);

  const rows = useMemo(
    () => sessionRows(workspaces, sessions, searchOpen ? query : ""),
    [query, searchOpen, sessions, workspaces],
  );
  const canStartChat = status === "connected" && workspaces.size > 0;
  const hostAddress = endpoint ?? saved?.endpoint;

  const closeSearch = (): void => {
    if (!searchOpen) return;
    Keyboard.dismiss();
    morphLayout(reduceMotion);
    setSearchOpen(false);
    setQuery("");
  };
  const openNewChat = (): void => {
    if (!canStartChat) return;
    Keyboard.dismiss();
    const workspaceId = workspaces.size === 1 ? workspaces.keys().next().value : undefined;
    router.push({
      pathname: "/chat-options",
      params: { section: "new", source: "dock", ...(workspaceId && { workspaceId }) },
    });
  };
  const openSession = ({ workspace, session }: SessionRow): void => {
    Keyboard.dismiss();
    if (session) selectSession(workspace.workspaceId, session.sessionId);
    router.push({ pathname: "/session/[id]", params: { id: workspace.workspaceId } });
  };
  const forgetHost = (): void => {
    Alert.alert("Forget this host?", "Supaplane will disconnect and remove its saved address.", [
      { text: "Cancel", style: "cancel" },
      { text: "Forget host", style: "destructive", onPress: () => void forget() },
    ]);
  };
  const updateDock = async (value: boolean): Promise<void> => {
    if (dockWritePending.current || iconsOnly === null || value === iconsOnly) return;
    dockWritePending.current = true;
    setSavingDock(true);
    try {
      await saveDockIconsOnly(value);
      morphLayout(reduceMotion);
      setIconsOnly(value);
    } catch {
      Alert.alert("Could not save dock appearance", "Try changing the setting again.");
    } finally {
      dockWritePending.current = false;
      setSavingDock(false);
    }
  };

  return (
    <SafeAreaView style={styles.root} edges={["top", "left", "right"]}>
      <Stack.Screen options={{ headerShown: false }} />
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={styles.fill}
      >
        <View style={styles.fill}>
          {largeText && searchOpen ? null : (
            <View style={styles.headerRow}>
              <Text
                accessibilityRole="header"
                maxFontSizeMultiplier={1.6}
                style={typography.display}
              >
                {destination === "sessions" ? "Sessions" : "Hosts"}
              </Text>
            </View>
          )}
          <ConnectionBanner />
          {destination === "sessions" ? (
            <FlatList
              ref={list}
              style={listStyle}
              data={rows}
              keyExtractor={(row) => row.session?.sessionId ?? row.workspace.workspaceId}
              contentContainerStyle={[
                rows.length === 0 ? styles.emptyWrap : styles.sessionList,
                { paddingBottom: listPadding },
              ]}
              scrollIndicatorInsets={{ bottom: listPadding }}
              keyboardShouldPersistTaps="handled"
              ListEmptyComponent={
                <Text style={[typography.bodyMuted, styles.empty]}>
                  {query.trim() ? "No sessions match your search." : emptyWorkspaceNextStep()}
                </Text>
              }
              renderItem={({ item, index }) => (
                <>
                  <SessionListRow
                    row={item}
                    largeText={largeText}
                    onPress={() => openSession(item)}
                  />
                  {index < rows.length - 1 ? <SessionListSeparator largeText={largeText} /> : null}
                </>
              )}
            />
          ) : (
            <ScrollView
              style={listStyle}
              contentContainerStyle={[styles.list, { paddingBottom: listPadding }]}
            >
              {hostAddress ? (
                <View style={styles.card}>
                  <Text style={styles.hostTitle}>
                    {serverLabel || saved?.label || "Daemon host"}
                  </Text>
                  <Text selectable style={typography.caption}>
                    {hostAddress}
                  </Text>
                  {saved ? (
                    <View style={styles.hostAction}>
                      <Button label="Forget host" onPress={forgetHost} variant="secondary" />
                    </View>
                  ) : null}
                </View>
              ) : (
                <Button
                  label="Pair a host"
                  onPress={() => router.replace("/connect")}
                  variant="secondary"
                />
              )}
              <View style={styles.card}>
                <Text accessibilityRole="header" style={styles.hostTitle}>
                  Dock
                </Text>
                <View style={styles.preferenceRow}>
                  <Text
                    accessibilityElementsHidden
                    importantForAccessibility="no"
                    style={styles.preferenceLabel}
                  >
                    Icons only
                  </Text>
                  <Switch
                    accessibilityLabel="Icons only"
                    accessibilityHint="Hides visible labels on the dock"
                    disabled={iconsOnly === null || savingDock}
                    hitSlop={spacing.sm}
                    onValueChange={(value) => void updateDock(value)}
                    trackColor={{ true: colors.accent }}
                    value={iconsOnly === true}
                  />
                </View>
              </View>
            </ScrollView>
          )}
          {iconsOnly === null ? null : (
            <SessionDock
              destination={destination}
              searchOpen={searchOpen}
              query={query}
              bottomInset={bottomInset}
              canStartChat={canStartChat}
              largeText={largeText}
              iconsOnly={iconsOnly}
              onSelect={(next) => {
                if (!searchOpen && next !== destination) morphLayout(reduceMotion);
                closeSearch();
                setDestination(next);
              }}
              onSearch={() => {
                if (searchOpen) {
                  closeSearch();
                  return;
                }
                morphLayout(reduceMotion);
                setDestination("sessions");
                setSearchOpen(true);
              }}
              onChangeQuery={(text) => {
                list.current?.scrollToOffset({ offset: 0, animated: false });
                setQuery(text);
              }}
              onCloseSearch={closeSearch}
              onNewChat={openNewChat}
              onLayout={({ nativeEvent }) => setDockHeight(nativeEvent.layout.height)}
            />
          )}
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  fill: { flex: 1 },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  sessionList: { paddingHorizontal: spacing.lg, paddingTop: spacing.xs },
  list: { padding: spacing.lg, gap: spacing.md },
  emptyWrap: { flexGrow: 1, justifyContent: "center", padding: spacing.xl },
  empty: { textAlign: "center" },
  hostTitle: { ...typography.title, fontSize: 17 },
  hostAction: { marginTop: spacing.sm, alignSelf: "flex-start" },
  preferenceRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.md,
    minHeight: 44,
  },
  preferenceLabel: { ...typography.body, flexShrink: 1 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: spacing.xl,
    padding: spacing.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    gap: spacing.xs,
  },
});
