import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { type ComponentProps, useState } from "react";
import { Composer } from "./Composer.js";

const meta = {
  title: "Workbench/Composer",
  component: Composer,
  args: {
    session: {
      sessionId: "design-system",
      workspaceId: "workbench",
      providerId: "claude",
      title: "Fold design system",
      status: "idle",
      startedAt: 0,
      updatedAt: 0,
      forkCount: 0,
    },
    draft: "Review the workspace selection colours in both themes.",
    connected: true,
    synchronised: true,
    enabled: true,
    stopping: false,
    pending: null,
    onChange: fn(),
    onSend: fn(),
    onStop: fn(),
    onDismissUncertain: fn(),
  },
  render: function Render(args: ComponentProps<typeof Composer>) {
    const [draft, setDraft] = useState(args.draft);
    return (
      <div className="w-[640px] max-w-full py-4">
        <Composer
          {...args}
          draft={draft}
          enabled={args.enabled && draft.trim().length > 0}
          onChange={setDraft}
          onSend={() => {
            args.onSend();
            setDraft("");
          }}
        />
      </div>
    );
  },
} satisfies Meta<typeof Composer>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Ready: Story = {};

export const OfflineDraft: Story = {
  args: { connected: false, synchronised: false, enabled: false },
};
