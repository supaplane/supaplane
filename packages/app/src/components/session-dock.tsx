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
import { useSafeAreaInsets } from "react-native-safe-area-context";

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
const LABELLED_TAB_ICON_SIZE = 21;
const SEARCH_ICON_SIZE = 19;
const LARGE_DOCK_ICON_SIZE = 28;
const PRIMARY_ICON_SIZE = 24;
const LARGE_PRIMARY_ICON_SIZE = 30;
const COMPOSE_SIZE = CONTROL_SIZE + spacing.sm;
const DOCK_ITEM_COUNT = 3;
const ICON_ONLY_ITEM_WIDTH = 52;
const LABELLED_ITEM_WIDTH = 78;
const LARGE_LABELLED_ITEM_WIDTH = 90;
const MAX_DOCK_WIDTH = 470;
const COMPACT_LABEL_WIDTH = 84;
const COMPACT_LABEL_SCALE = 1.35;
const ROOMY_LABEL_SCALE = 1.65;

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
  const { left, right } = useSafeAreaInsets();
  const searchIconSize = largeText ? LARGE_DOCK_ICON_SIZE : SEARCH_ICON_SIZE;
  const tabIconSize = largeText
    ? LARGE_DOCK_ICON_SIZE
    : iconsOnly
      ? PRIMARY_ICON_SIZE
      : LABELLED_TAB_ICON_SIZE;
  const preferredItemWidth = iconsOnly
    ? ICON_ONLY_ITEM_WIDTH
    : largeText
      ? LARGE_LABELLED_ITEM_WIDTH
      : LABELLED_ITEM_WIDTH;
  const rowWidth = Math.min(width - left - right - spacing.lg * 2, MAX_DOCK_WIDTH);
  const tabPadding = spacing.xs * 2;
  const availableItemWidth = (rowWidth - COMPOSE_SIZE - spacing.sm - tabPadding) / DOCK_ITEM_COUNT;
  const itemWidth = Math.max(CONTROL_SIZE, Math.min(preferredItemWidth, availableItemWidth));
  const tabsWidth = itemWidth * DOCK_ITEM_COUNT + tabPadding;
  const searchOrigin = tabsWidth - spacing.xs - (itemWidth + CONTROL_SIZE) / 2;
  const labelScaleLimit = itemWidth < COMPACT_LABEL_WIDTH ? COMPACT_LABEL_SCALE : ROOMY_LABEL_SCALE;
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
          style={[
            styles.searchPanel,
            searchOpen ? styles.searchExpanded : styles.searchCollapsed,
            !searchOpen && { marginStart: searchOrigin },
          ]}
        >
          <GlassSurface glass={glass} cornerRadius={radius.pill} style={styles.search}>
            <Feather
              accessible={false}
              accessibilityElementsHidden
              allowFontScaling={false}
              name="search"
              size={searchIconSize}
              color={colors.textSecondary}
            />
            <TextInput
              ref={searchInput}
              accessibilityLabel="Search sessions"
              maxFontSizeMultiplier={2}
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
                size={searchIconSize}
                color={colors.text}
              />
            </Pressable>
          </GlassSurface>
        </View>
        <View style={styles.controls}>
          <GlassSurface
            glass={glass}
            cornerRadius={radius.pill}
            style={[styles.tabs, { width: tabsWidth }]}
          >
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
              size={largeText ? LARGE_PRIMARY_ICON_SIZE : PRIMARY_ICON_SIZE}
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
  controls: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: spacing.sm,
  },
  tabs: {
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
    paddingVertical: spacing.xs,
    borderRadius: radius.pill,
    gap: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  active: { backgroundColor: "rgba(232, 179, 61, 0.18)" },
  label: { ...typography.caption, fontWeight: "600" },
  compose: {
    width: COMPOSE_SIZE,
    height: COMPOSE_SIZE,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  searchPanel: { alignSelf: "flex-start", overflow: "hidden", borderRadius: radius.pill },
  searchExpanded: { width: "100%", marginBottom: spacing.sm },
  searchCollapsed: { width: CONTROL_SIZE, height: 0 },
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
