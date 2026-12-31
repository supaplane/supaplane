import { SessionStateSchema, WorkspaceStateSchema } from "@echohello/protocol";
import { describe, expect, it } from "vitest";

import { sessionRows } from "./session-search.js";

const app = WorkspaceStateSchema.parse({
  workspaceId: "app",
  repoName: "Supaplane",
  cwd: "/tmp/supaplane",
  branch: "fix/reconnect",
  activeSessionId: "current",
  freshness: "active",
  updatedAt: 100,
});
const docs = WorkspaceStateSchema.parse({
  workspaceId: "docs",
  repoName: "Docs",
  cwd: "/tmp/docs",
  updatedAt: 100,
});
const current = SessionStateSchema.parse({
  sessionId: "current",
  workspaceId: app.workspaceId,
  providerId: "claude",
  title: "Handle reconnect conflicts",
  status: "running",
  startedAt: 0,
  updatedAt: 100,
});
const older = { ...current, sessionId: "older", title: "Audit iOS gesture support", updatedAt: 50 };
const workspaces = new Map([
  [app.workspaceId, app],
  [docs.workspaceId, docs],
]);
const sessions = new Map([
  [older.sessionId, older],
  [current.sessionId, current],
]);

describe("sessionRows", () => {
  it("shows a single row for each workspace without a query", () => {
    expect(sessionRows(workspaces, sessions, " ")).toEqual([
      { workspace: app, session: current },
      { workspace: docs, session: null },
    ]);
  });

  it("finds historical chats by title and workspace even when neither is an exact match", () => {
    expect(sessionRows(workspaces, sessions, "  iOS   Supaplane ")).toEqual([
      { workspace: app, session: older },
    ]);
    expect(sessionRows(workspaces, sessions, "iOS conflicts")).toEqual([]);
  });

  it("sorts matching chats by recency and includes matching workspaces without chats", () => {
    expect(sessionRows(workspaces, sessions, "fix/reconnect")).toEqual([
      { workspace: app, session: current },
      { workspace: app, session: older },
    ]);
    expect(sessionRows(workspaces, sessions, "docs")).toEqual([{ workspace: docs, session: null }]);
  });

  it("pins coordinators above workers and supports searching by role, branch, and report", () => {
    const coordWs = WorkspaceStateSchema.parse({
      workspaceId: "ws_coord",
      projectId: "prj_1",
      repoName: "Supaplane",
      cwd: "/tmp/home/projects/prj_1/coordinator-cwd",
      freshness: "active",
      updatedAt: 200,
    });
    const workerWs = WorkspaceStateSchema.parse({
      workspaceId: "ws_worker",
      projectId: "prj_1",
      repoName: "Supaplane",
      cwd: "/tmp/home/worktrees/prj_1/auth",
      branch: "worker/auth",
      freshness: "active",
      updatedAt: 200,
    });
    const coordSession = SessionStateSchema.parse({
      sessionId: "ses_coord",
      workspaceId: "ws_coord",
      projectId: "prj_1",
      providerId: "claude",
      role: "coordinator",
      title: "Project coordinator",
      status: "idle",
      startedAt: 0,
      updatedAt: 200,
    });
    const workerSession = SessionStateSchema.parse({
      sessionId: "ses_worker",
      workspaceId: "ws_worker",
      projectId: "prj_1",
      coordinatorSessionId: "ses_coord",
      providerId: "opencode",
      role: "worker",
      title: "Auth worker",
      status: "waiting",
      startedAt: 0,
      updatedAt: 210,
      ownership: {
        branch: "worker/auth",
        baseRef: "main",
        worktreePath: "/tmp/home/worktrees/prj_1/auth",
      },
      latestReport: {
        reportId: "rep_1",
        sessionId: "ses_worker",
        projectId: "prj_1",
        kind: "blocked",
        summary: "Need OAuth redirect decision",
        commits: [],
        changedFiles: [],
        findings: [],
        verification: [],
        createdAt: 210,
      },
    });
    const fleetWorkspaces = new Map([
      [workerWs.workspaceId, workerWs],
      [coordWs.workspaceId, coordWs],
    ]);
    const fleetSessions = new Map([
      [workerSession.sessionId, workerSession],
      [coordSession.sessionId, coordSession],
    ]);

    const ordered = sessionRows(fleetWorkspaces, fleetSessions, "");
    expect(ordered.map((r) => r.session?.sessionId)).toEqual(["ses_coord", "ses_worker"]);
    expect(
      sessionRows(fleetWorkspaces, fleetSessions, "coordinator").map((r) => r.session?.sessionId),
    ).toEqual(["ses_coord"]);
    expect(
      sessionRows(fleetWorkspaces, fleetSessions, "blocked redirect").map(
        (r) => r.session?.sessionId,
      ),
    ).toEqual(["ses_worker"]);
  });
});
