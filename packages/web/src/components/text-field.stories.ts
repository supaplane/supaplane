import type { Meta, StoryObj } from "@storybook/react-vite";
import { TextField } from "./text-field.js";

const meta = {
  title: "Components/Text field",
  component: TextField,
  tags: ["autodocs"],
  args: {
    label: "Workspace directory",
    placeholder: "/Users/you/code/project",
    hint: "Use an absolute path on the daemon host.",
  },
} satisfies Meta<typeof TextField>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Invalid: Story = {
  args: { defaultValue: "./project", error: "Enter an absolute path." },
};

export const Disabled: Story = {
  args: { defaultValue: "/Users/you/code/project", disabled: true },
};
