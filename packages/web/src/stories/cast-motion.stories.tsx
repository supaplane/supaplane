/* eslint-disable react/iframe-missing-sandbox -- The bundled Cast modules load from the same Storybook origin. */
import type { Meta, StoryObj } from "@storybook/react-vite";

const meta = {
  title: "Fold/Motion",
  parameters: { layout: "fullscreen" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const CastDiagrams: Story = {
  render: () => (
    <iframe
      className="block h-dvh w-full border-0"
      title="Cast diagrams and interface motion"
      src="./cast/motion.html"
      sandbox="allow-scripts allow-same-origin"
    />
  ),
};
