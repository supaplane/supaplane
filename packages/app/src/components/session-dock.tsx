import { useEffect, useRef } from "react";
import Feather from "@expo/vector-icons/Feather";
import {
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
} from "react-native";

import { colors, radius, spacing, typography } from "../theme.js";
import { GlassButton } from "./glass-button.js";
import { GlassSurface, useLiquidGlass } from "./glass-surface.js";

export type DockDestination = "sessions" | "hosts";

interface Props {
  destination: DockDestination;
  searchOpen: boolean;
  query: string;
  bottomInset: number;
  canStartChat: boolean;
  largeText: boolean;
  iconsOnly: boolean;
  onSelect: (destination: DockDestination) => void;
  onSearch: () => void;
  onChangeQuery: (value: string) => void;
  onCloseSearch: () => void;
  onNewChat: () => void;
  onLayout: (event: LayoutChangeEvent) => void;
}

const CONTROL_SIZE = 48;
const DOCK_ICON_SIZE = 19;
const PRIMARY_ICON_SIZE = 24;
const MAX_DOCK_WIDTH = 470;

export function SessionDock({
  destination,
  searchOpen,
  query,
  bottomInset,
  canStartChat,
  largeText,
  iconsOnly,
  onSelect,
  onSearch,
  onChangeQuery,
  onCloseSearch,
  onNewChat,
  onLayout,
}: Props) {
  const glass = useLiquidGlass();
  const { width } = useWindowDimensions();
  const iconSize = largeText ? 24 : DOCK_ICON_SIZE;
  const tabIconSize = iconsOnly ? Math.max(iconSize, PRIMARY_ICON_SIZE) : iconSize;
  const labelScaleLimit = width < 360 ? 1.35 : 1.65;
  const searchInput = useRef<TextInput>(null);

  useEffect(() => {
    if (searchOpen) searchInput.current?.focus();
  }, [searchOpen]);

  return (
    <View pointerEvents="box-none" style={[styles.position, { bottom: bottomInset }]}>
      <View pointerEvents="box-none" style={styles.dock} onLayout={onLayout}>
        <View
          pointerEvents={searchOpen ? "auto" : "none"}
          accessibilityElementsHidden={!searchOpen}
          importantForAccessibility={searchOpen ? "auto" : "no-hide-descendants"}
          style={[styles.searchPanel, searchOpen ? styles.searchExpanded : styles.searchCollapsed]}
        >
          <GlassSurface glass={glass} cornerRadius={radius.pill} style={styles.search}>
            <Feather
              accessible={false}
              accessibilityElementsHidden
              allowFontScaling={false}
              name="search"
              size={iconSize}
              color={colors.textSecondary}
            />
            <TextInput
              ref={searchInput}
              accessibilityLabel="Search sessions"
              autoCorrect={false}
              autoCapitalize="none"
              keyboardAppearance="dark"
              returnKeyType="search"
              placeholder={largeText ? "Search" : "Search sessions"}
              placeholderTextColor={colors.textMuted}
              selectionColor={colors.accent}
              value={query}
              onChangeText={onChangeQuery}
              editable={searchOpen}
              style={styles.searchInput}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close search"
              accessibilityShowsLargeContentViewer
              accessibilityLargeContentTitle="Close search"
              onPress={onCloseSearch}
              style={({ pressed }) => [styles.close, pressed && styles.pressed]}
            >
              <Feather
                accessible={false}
                allowFontScaling={false}
                name="x"
                size={iconSize}
                color={colors.text}
              />
            </Pressable>
          </GlassSurface>
        </View>
        <View style={styles.controls}>
          <GlassSurface glass={glass} cornerRadius={radius.pill} style={styles.tabs}>
            <View style={styles.tabRow}>
              <View
                pointerEvents="none"
                style={[styles.selection, { left: destination === "sessions" ? "0%" : "33.333%" }]}
              />
              <DockItem
                label="Sessions"
                icon="message-circle"
                iconSize={tabIconSize}
                iconsOnly={iconsOnly}
                labelScaleLimit={labelScaleLimit}
                selected={destination === "sessions"}
                onPress={() => onSelect("sessions")}
              />
              <DockItem
                label="Hosts"
                icon="monitor"
                iconSize={tabIconSize}
                iconsOnly={iconsOnly}
                labelScaleLimit={labelScaleLimit}
                selected={destination === "hosts"}
                onPress={() => onSelect("hosts")}
              />
              <DockItem
                label="Search"
                icon="search"
                iconSize={tabIconSize}
                iconsOnly={iconsOnly}
                labelScaleLimit={labelScaleLimit}
                expanded={searchOpen}
                onPress={onSearch}
              />
            </View>
          </GlassSurface>
          <GlassButton
            glass={glass}
            tone={canStartChat ? "accent" : "neutral"}
            accessibilityLabel="New chat"
            accessibilityShowsLargeContentViewer
            accessibilityLargeContentTitle="New chat"
            accessibilityHint={
              canStartChat ? undefined : "Requires a connected host and a workspace"
            }
            accessibilityState={{ disabled: !canStartChat }}
            disabled={!canStartChat}
            onPress={onNewChat}
            contentStyle={styles.compose}
          >
            <Feather
              accessible={false}
              allowFontScaling={false}
              name="plus"
              size={largeText ? 30 : PRIMARY_ICON_SIZE}
              color={canStartChat ? colors.accentSoft : colors.textMuted}
            />
          </GlassButton>
        </View>
      </View>
    </View>
  );
}

function DockItem({
  label,
  icon,
  iconSize,
  iconsOnly,
  labelScaleLimit,
  selected,
  expanded,
  onPress,
}: {
  label: string;
  icon: React.ComponentProps<typeof Feather>["name"];
  iconSize: number;
  iconsOnly: boolean;
  labelScaleLimit: number;
  selected?: boolean;
  expanded?: boolean;
  onPress: () => void;
}) {
  const active = selected === true || expanded === true;
  const tint = active ? colors.accentSoft : colors.textSecondary;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityShowsLargeContentViewer
      accessibilityLargeContentTitle={label}
      accessibilityState={selected === undefined ? { expanded } : { selected }}
      onPress={onPress}
      style={({ pressed }) => [styles.item, expanded && styles.active, pressed && styles.pressed]}
    >
      <Feather
        accessible={false}
        allowFontScaling={false}
        name={icon}
        size={iconSize}
        color={tint}
      />
      {iconsOnly ? null : (
        <Text
          style={[styles.label, { color: tint }]}
          numberOfLines={1}
          maxFontSizeMultiplier={labelScaleLimit}
        >
          {label}
        </Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  position: {
    position: "absolute",
    left: spacing.lg,
    right: spacing.lg,
    alignItems: "center",
  },
  dock: { width: "100%", maxWidth: MAX_DOCK_WIDTH },
  controls: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  tabs: {
    flex: 1,
    padding: spacing.xs,
  },
  tabRow: { flexDirection: "row" },
  selection: {
    position: "absolute",
    top: 0,
    bottom: 0,
    width: "33.333%",
    borderRadius: radius.pill,
    backgroundColor: "rgba(232, 179, 61, 0.18)",
  },
  item: {
    flex: 1,
    minWidth: CONTROL_SIZE,
    minHeight: CONTROL_SIZE,
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.xs,
    borderRadius: radius.pill,
    gap: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  active: { backgroundColor: "rgba(232, 179, 61, 0.18)" },
  label: { ...typography.caption, fontWeight: "600" },
  compose: {
    width: CONTROL_SIZE + spacing.sm,
    height: CONTROL_SIZE + spacing.sm,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  searchPanel: { alignSelf: "flex-end", overflow: "hidden", borderRadius: radius.pill },
  searchExpanded: { width: "100%", marginBottom: spacing.sm },
  searchCollapsed: { width: CONTROL_SIZE, height: 0, marginRight: CONTROL_SIZE + spacing.xl },
  search: {
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: spacing.lg,
    paddingRight: spacing.xs,
    gap: spacing.sm,
  },
  searchInput: {
    ...typography.body,
    minHeight: CONTROL_SIZE,
    flex: 1,
    paddingVertical: spacing.sm,
  },
  close: {
    width: CONTROL_SIZE,
    height: CONTROL_SIZE,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: { opacity: 0.72 },
});
