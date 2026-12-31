import type { Meta, StoryObj } from "@storybook/react-vite";
import type { SessionState } from "@echohello/protocol";
import { fn } from "storybook/test";
import { InspectionPane } from "./inspection-pane.js";

const coordinator: SessionState = {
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
};

const authWorker: SessionState = {
  sessionId: "ses_worker_auth",
  workspaceId: "ws_worker_auth",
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
    reportId: "rep_auth",
    sessionId: "ses_worker_auth",
    projectId: "prj_supaplane",
    coordinatorSessionId: "ses_coord",
    kind: "blocked",
    summary: "Waiting on a schema decision for token expiry",
    commits: [],
    changedFiles: ["src/auth.ts"],
    findings: [],
    verification: [],
    createdAt: 9,
  },
};

const uiWorker: SessionState = {
  sessionId: "ses_worker_ui",
  workspaceId: "ws_worker_ui",
  projectId: "prj_supaplane",
  coordinatorSessionId: "ses_coord",
  parentSessionId: "ses_coord",
  providerId: "claude",
  role: "worker",
  title: "Settings screen",
  status: "running",
  startedAt: 0,
  updatedAt: 8,
  forkCount: 0,
  ownership: {
    branch: "worker/settings-ui",
    baseRef: "main",
    worktreePath: "/Users/dev/.supaplane/worktrees/prj_supaplane/settings",
  },
  latestReport: {
    reportId: "rep_ui",
    sessionId: "ses_worker_ui",
    projectId: "prj_supaplane",
    coordinatorSessionId: "ses_coord",
    kind: "checkpoint",
    summary: "Form layout done; wiring validation next",
    commits: ["4f1c2ab"],
    changedFiles: ["src/settings.tsx"],
    findings: [],
    verification: [],
    createdAt: 8,
  },
};

const reviewer: SessionState = {
  sessionId: "ses_review_auth",
  workspaceId: "ws_review_auth",
  projectId: "prj_supaplane",
  coordinatorSessionId: "ses_coord",
  targetSessionId: "ses_worker_auth",
  providerId: "claude",
  role: "reviewer",
  title: "Review worker/auth-flow",
  status: "done",
  startedAt: 0,
  updatedAt: 7,
  forkCount: 0,
  ephemeral: true,
};

const meta = {
  title: "Workbench/Inspector",
  component: InspectionPane,
  args: {
    project: {
      projectId: "prj_supaplane",
      name: "Supaplane",
      rootCwd: "/projects/supaplane",
      coordinatorSessionId: "ses_coord",
      contextRevision: 2,
      updatedAt: 0,
    },
    workspace: {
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
    session: coordinator,
    fleetSessions: [coordinator, authWorker, uiWorker, reviewer],
    hello: null,
    connected: true,
    onSelectSession: fn(),
    onSteerWorker: fn(async () => undefined),
    onInterruptWorker: fn(async () => undefined),
    onRequestReview: fn(async () => undefined),
    onStopWorker: fn(async () => undefined),
  },
  decorators: [
    (Story) => (
      <div style={{ width: 360, height: 720, display: "flex" }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof InspectionPane>;

export default meta;
type Story = StoryObj<typeof meta>;

export const CoordinatorDetails: Story = {};

export const WorkerDetails: Story = {
  args: { session: authWorker },
};

export const EmptyFleet: Story = {
  args: { fleetSessions: [] },
};
