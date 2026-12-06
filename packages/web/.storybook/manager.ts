import { GLOBALS_UPDATED } from "storybook/internal/core-events";
import { addons } from "storybook/manager-api";

import { type ThemeGlobalsUpdated, foldThemeName, foldThemes } from "./fold-themes.js";

function applyTheme(selection: unknown): void {
  const theme = foldThemes[foldThemeName(selection)];
  document.documentElement.dataset.theme = theme.base;
  addons.setConfig({ theme });
}

applyTheme("Dark");

addons.register("fold/appearance", (api) => {
  api.on(GLOBALS_UPDATED, ({ userGlobals }: ThemeGlobalsUpdated) => {
    applyTheme(userGlobals.theme);
  });
});
