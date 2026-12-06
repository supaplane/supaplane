import { DocsContainer, type DocsContainerProps } from "@storybook/addon-docs/blocks";
import { type PropsWithChildren, type ReactElement, useEffect, useState } from "react";
import { GLOBALS_UPDATED } from "storybook/internal/core-events";

import { type ThemeGlobalsUpdated, foldThemeName, foldThemes } from "./fold-themes.js";

export function FoldDocsContainer({
  context,
  children,
}: PropsWithChildren<DocsContainerProps>): ReactElement {
  const { channel } = context;
  const [theme, setTheme] = useState(() => {
    const updates: [ThemeGlobalsUpdated] | undefined = channel.last(GLOBALS_UPDATED);
    return foldThemeName(updates?.[0].userGlobals.theme);
  });

  useEffect(() => {
    function handleThemeChange({ userGlobals }: ThemeGlobalsUpdated): void {
      setTheme(foldThemeName(userGlobals.theme));
    }

    channel.on(GLOBALS_UPDATED, handleThemeChange);
    return () => {
      channel.off(GLOBALS_UPDATED, handleThemeChange);
    };
  }, [channel]);

  return (
    <DocsContainer context={context} theme={foldThemes[theme]}>
      {children}
    </DocsContainer>
  );
}
