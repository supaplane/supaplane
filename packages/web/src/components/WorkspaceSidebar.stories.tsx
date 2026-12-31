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

export const CoordinatedProject: Story = {
  args: {
    projects: [
      {
        projectId: "prj_supaplane",
        name: "Supaplane",
        rootCwd: "/projects/supaplane",
        coordinatorSessionId: "ses_coord",
        contextRevision: 2,
        updatedAt: 0,
      },
    ],
    workspaces: [
      {
        workspaceId: "ws_coord",
        projectId: "prj_supaplane",
        kind: "directory",
        managedByDaemon: true,
        cwd: "/Users/dev/.supaplane/projects/prj_supaplane/coordinator-cwd",
        repoName: "Supaplane",
        freshness: "active",
        dirty: false,
        updatedAt: 0,
      },
      {
        workspaceId: "ws_worker_a",
        projectId: "prj_supaplane",
        kind: "worktree",
        managedByDaemon: true,
        cwd: "/Users/dev/.supaplane/worktrees/prj_supaplane/auth",
        repoName: "Supaplane",
        branch: "worker/auth-flow",
        freshness: "active",
        dirty: false,
        updatedAt: 0,
      },
    ],
    sessions: [
      {
        sessionId: "ses_coord",
        workspaceId: "ws_coord",
        projectId: "prj_supaplane",
        providerId: "claude",
        role: "coordinator",
        title: "Release coordinator",
        status: "running",
        startedAt: 0,
        updatedAt: 10,
        forkCount: 0,
      },
      {
        sessionId: "ses_worker_a",
        workspaceId: "ws_worker_a",
        projectId: "prj_supaplane",
        coordinatorSessionId: "ses_coord",
        parentSessionId: "ses_coord",
        providerId: "opencode",
        role: "worker",
        title: "Auth middleware",
        status: "waiting",
        startedAt: 0,
        updatedAt: 9,
        forkCount: 0,
        ownership: {
          branch: "worker/auth-flow",
          baseRef: "main",
          worktreePath: "/Users/dev/.supaplane/worktrees/prj_supaplane/auth",
        },
        latestReport: {
          reportId: "rep_1",
          sessionId: "ses_worker_a",
          projectId: "prj_supaplane",
          coordinatorSessionId: "ses_coord",
          kind: "blocked",
          summary: "Waiting on schema decision for token expiry",
          commits: [],
          changedFiles: ["src/auth.ts"],
          findings: [],
          verification: [],
          createdAt: 9,
        },
      },
    ],
    selectedWorkspaceId: "ws_coord",
    selectedSessionId: "ses_coord",
  },
};
