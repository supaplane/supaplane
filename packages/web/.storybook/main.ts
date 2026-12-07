import type { StorybookConfig } from "@storybook/react-vite";

const config: StorybookConfig = {
  framework: "@storybook/react-vite",
  stories: [
    "../src/stories/*.mdx",
    "../src/stories/*.stories.tsx",
    "../src/components/*.stories.@(ts|tsx)",
  ],
  storySorts: [
    { order: ["Fold", ["Start here", "Foundations", "Motion", "Cast"], "Components", "Workbench"] },
  ],
  staticDirs: [{ from: "../../cast/demo-dist", to: "/cast" }],
  addons: ["@storybook/addon-docs", "@storybook/addon-themes"],
  core: { disableTelemetry: true },
};

export default config;
