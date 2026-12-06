import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";

import { ConnectionBanner } from "./ConnectionBanner.js";

const meta = {
  title: "Components/Connection banner",
  component: ConnectionBanner,
  tags: ["autodocs"],
  args: { onSettings: fn() },
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof ConnectionBanner>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Connecting: Story = {
  args: { phase: "connecting" },
};

export const Reconnecting: Story = {
  args: { phase: "reconnecting" },
};

export const Offline: Story = {
  args: { phase: "offline" },
};
