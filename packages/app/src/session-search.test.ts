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
});
