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

export function ModelIcon({ mark }: { mark: ModelMark | undefined }) {
  return mark ? (
    <Image accessible={false} source={marks[mark]} style={styles.logo} resizeMode="contain" />
  ) : (
    <Text accessible={false} allowFontScaling={false} style={styles.fallback}>
      ◇
    </Text>
  );
}

const styles = StyleSheet.create({
  logo: { width: 18, height: 18 },
  fallback: { width: 18, textAlign: "center", fontSize: 17, color: colors.textSecondary },
});
