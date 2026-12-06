import { create } from "storybook/theming";

const brand = {
  brandTitle: "Supaplane Fold",
  fontBase: '"Inter", system-ui, sans-serif',
  fontCode: '"JetBrains Mono", monospace',
  appBorderRadius: 8,
  inputBorderRadius: 8,
};

export const foldThemes = {
  Dark: create({
    ...brand,
    base: "dark",
    colorPrimary: "#f5f0e8",
    colorSecondary: "#e8b33d",
    appBg: "#040404",
    appContentBg: "#000000",
    appHoverBg: "#1d1c1a",
    appPreviewBg: "#000000",
    appBorderColor: "#1c1b19",
    textColor: "#f5f0e8",
    textInverseColor: "#0a0a0a",
    textMutedColor: "#a8a29e",
    barTextColor: "#cfc9c1",
    barSelectedColor: "#e8b33d",
    barHoverColor: "#f2c25c",
    barBg: "#000000",
    inputBg: "#0c0b0a",
    inputBorder: "#827d77",
    inputTextColor: "#f5f0e8",
  }),
  Light: create({
    ...brand,
    base: "light",
    colorPrimary: "#1a1a1a",
    colorSecondary: "#8c6110",
    appBg: "#eee7db",
    appContentBg: "#f8f4ec",
    appHoverBg: "#e8e0d4",
    appPreviewBg: "#f5f0e8",
    appBorderColor: "#d4c9b8",
    textColor: "#1a1a1a",
    textInverseColor: "#fafaf8",
    textMutedColor: "#57524c",
    barTextColor: "#3f3b37",
    barSelectedColor: "#8c6110",
    barHoverColor: "#7c5509",
    barBg: "#f5f0e8",
    inputBg: "#fafaf8",
    inputBorder: "#81776c",
    inputTextColor: "#1a1a1a",
  }),
};

export interface ThemeGlobalsUpdated {
  userGlobals: { theme?: unknown };
}

export function foldThemeName(theme: unknown): keyof typeof foldThemes {
  return theme === "Light" ? "Light" : "Dark";
}
