import type { Meta, StoryObj } from "@storybook/react-vite";

import { StatusChip } from "./StatusChip.js";

const meta = {
  title: "Components/Status chip",
  component: StatusChip,
  tags: ["autodocs"],
} satisfies Meta<typeof StatusChip>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Live: Story = {
  args: { tone: "live", label: "Working" },
};

export const Landed: Story = {
  args: { tone: "landed", label: "Done" },
};

export const Error: Story = {
  args: { tone: "error", label: "Error" },
};

export const Muted: Story = {
  args: { tone: "muted", label: "Paused" },
};
