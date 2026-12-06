import type { Meta, StoryObj } from "@storybook/react-vite";

import { ConnectionBanner } from "./ConnectionBanner.js";

const meta = {
  title: "Components/Connection banner",
  component: ConnectionBanner,
  tags: ["autodocs"],
  args: { serverId: null, error: null },
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof ConnectionBanner>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Connecting: Story = {
  args: { connected: false },
};

export const Connected: Story = {
  args: { connected: true, serverId: "work-mac" },
};

export const Offline: Story = {
  args: { connected: false, error: "Could not reach Work Mac" },
};
