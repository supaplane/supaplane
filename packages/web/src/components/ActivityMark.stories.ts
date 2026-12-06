import type { Meta, StoryObj } from "@storybook/react-vite";

import { ActivityMark } from "./ActivityMark.js";

const meta = {
  title: "Components/Activity mark",
  component: ActivityMark,
  tags: ["autodocs"],
  args: { size: 16 },
} satisfies Meta<typeof ActivityMark>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Idle: Story = {
  args: { state: "idle" },
};

export const Working: Story = {
  args: { state: "working" },
};

export const EmptyState: Story = {
  args: { state: "idle", size: 32, label: "No activity yet" },
};
