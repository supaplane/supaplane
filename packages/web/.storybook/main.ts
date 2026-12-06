import type { StorybookConfig } from "@storybook/react-vite";

const config: StorybookConfig = {
  framework: "@storybook/react-vite",
  stories: ["../src/stories/*.mdx", "../src/components/*.stories.@(ts|tsx)"],
  storySorts: [{ order: ["Fold", ["Start here", "Foundations"], "Components", "Workbench"] }],
  addons: ["@storybook/addon-docs", "@storybook/addon-themes"],
  core: { disableTelemetry: true },
};

export default config;
