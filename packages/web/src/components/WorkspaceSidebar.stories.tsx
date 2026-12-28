import type { Meta, StoryObj } from "@storybook/react-vite";
import { useGlobals } from "storybook/preview-api";
import { fn } from "storybook/test";
import { type ComponentProps, useState } from "react";
import { WorkspaceSidebar } from "./WorkspaceSidebar.js";

const meta = {
  title: "Workbench/Navigation",
  component: WorkspaceSidebar,
  args: {
    workspaces: [
      {
        workspaceId: "workbench",
        cwd: "/projects/supaplane",
        repoName: "Supaplane",
        branch: "main",
        freshness: "active",
        dirty: false,
        updatedAt: 0,
      },
    ],
    sessions: [
      {
        sessionId: "design-system",
        workspaceId: "workbench",
        providerId: "claude",
        title: "Fold design system",
        providerActivity: {
          selectedBindingId: "H1",
          bindings: [
            {
              bindingId: "C1",
              providerId: "codex",
              participating: true,
              working: false,
              approvals: 1,
              recoverable: false,
            },
            {
              bindingId: "H1",
              providerId: "claude",
              participating: true,
              working: true,
              approvals: 0,
              recoverable: false,
            },
            {
              bindingId: "O1",
              providerId: "opencode",
              participating: false,
              working: false,
              approvals: 0,
              recoverable: true,
            },
          ],
        },
        status: "running",
        startedAt: 0,
        updatedAt: 0,
        forkCount: 0,
      },
      {
        sessionId: "desktop-build",
        workspaceId: "workbench",
        providerId: "opencode",
        title: "Desktop build",
        status: "done",
        startedAt: 0,
        updatedAt: 0,
        forkCount: 0,
      },
    ],
    selectedWorkspaceId: "workbench",
    selectedSessionId: "design-system",
    connected: true,
    theme: "dark",
    onSelectWorkspace: fn(),
    onSelectSession: fn(),
    onOpenWorkspace: fn(),
    onSettings: fn(),
    onToggleTheme: fn(),
  },
  render: function Render(args: ComponentProps<typeof WorkspaceSidebar>) {
    const [globals, updateGlobals] = useGlobals();
    const theme = globals.theme === "Light" ? "light" : "dark";
    const [workspaceId, setWorkspaceId] = useState(args.selectedWorkspaceId);
    const [sessionId, setSessionId] = useState(args.selectedSessionId);
    return (
      <div className="h-[520px] w-[var(--fold-layout-sidebar-w)] max-w-full overflow-hidden rounded-xl border border-fold-border">
        <WorkspaceSidebar
          {...args}
          selectedWorkspaceId={workspaceId}
          selectedSessionId={sessionId}
          onSelectWorkspace={setWorkspaceId}
          onSelectSession={setSessionId}
          theme={theme}
          onToggleTheme={() => updateGlobals({ theme: theme === "dark" ? "Light" : "Dark" })}
        />
      </div>
    );
  },
} satisfies Meta<typeof WorkspaceSidebar>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Selected: Story = {};

export const Empty: Story = {
  args: { workspaces: [], sessions: [], selectedWorkspaceId: null, selectedSessionId: null },
};
