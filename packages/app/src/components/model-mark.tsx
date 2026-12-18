import { Image, type ImageSourcePropType, StyleSheet, Text } from "react-native";

import claude from "../assets/model-marks/claude-color.png";
import codex from "../assets/model-marks/codex.png";
import cursor from "../assets/model-marks/cursor.png";
import gemini from "../assets/model-marks/gemini-color.png";
import openai from "../assets/model-marks/openai.png";
import opencode from "../assets/model-marks/opencode.png";
import type { ModelMark } from "../chat-model.js";
import { colors } from "../theme.js";

// Bundled dark-mode marks from @lobehub/icons-static-png 2.13.0.
const marks: Record<ModelMark, ImageSourcePropType> = {
  claude,
  codex,
  cursor,
  gemini,
  openai,
  opencode,
};

const DEFAULT_SIZE = 18;

export function ModelIcon({
  mark,
  size = DEFAULT_SIZE,
}: {
  mark: ModelMark | undefined;
  size?: number;
}) {
  return mark ? (
    <Image
      accessible={false}
      source={marks[mark]}
      style={{ width: size, height: size }}
      resizeMode="contain"
    />
  ) : (
    <Text
      accessible={false}
      allowFontScaling={false}
      style={[styles.fallback, { width: size, fontSize: size - 1 }]}
    >
      ◇
    </Text>
  );
}

const styles = StyleSheet.create({
  fallback: { textAlign: "center", color: colors.textSecondary },
});
