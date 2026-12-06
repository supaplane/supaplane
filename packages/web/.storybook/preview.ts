import { withThemeByDataAttribute } from "@storybook/addon-themes";
import type { Preview, ReactRenderer } from "@storybook/react-vite";

import { FoldDocsContainer } from "./fold-docs-container.js";
import "../src/styles.css";
import "./preview.css";

const preview: Preview = {
  decorators: [
    withThemeByDataAttribute<ReactRenderer>({
      themes: { Dark: "dark", Light: "light" },
      defaultTheme: "Dark",
      attributeName: "data-theme",
    }),
  ],
  parameters: {
    backgrounds: { disable: true },
    docs: { container: FoldDocsContainer },
  },
};

export default preview;
