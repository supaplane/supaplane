import { providerBrand } from "@echohello/client";
import { Image, Text } from "react-native";
import claude from "../../../../brand/providers/claude.png";
import codex from "../../../../brand/providers/codex.png";
import cursor from "../../../../brand/providers/cursor.png";
import opencode from "../../../../brand/providers/opencode.png";
import pi from "../../../../brand/providers/pi.png";
import { colors } from "../theme.js";

const marks = { claude, codex, cursor, opencode, pi };
export function ProviderMark({ id, size, color }: { id: string; size: number; color?: string }) {
  const { mark, label } = providerBrand(id);
  const tintColor = color ?? (mark === "claude" ? "#da7756" : colors.text);
  return mark ? (
    <Image
      accessible={false}
      source={marks[mark]}
      style={{ width: size, height: size, tintColor }}
    />
  ) : (
    <Text accessible={false} allowFontScaling={false} style={{ color: tintColor, fontSize: size }}>
      {label[0]?.toUpperCase()}
    </Text>
  );
}
