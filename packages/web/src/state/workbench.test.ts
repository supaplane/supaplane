import { describe, expect, it } from "vitest";
import {
  HelloAckMessageSchema,
  SessionStateSchema,
  WorkspaceStateSchema,
} from "@echohello/protocol";
import { canSend, initialWorkbench, reduceWorkbench } from "./workbench.js";

const hello = HelloAckMessageSchema.parse({
  type: "hello_ack",
  serverId: "srv_test",
  serverVersion: "test",
  protocolVersion: 1,
  capabilities: {},
  daemon: { startedAt: 0, platform: "test", arch: "test" },
});
const workspace = WorkspaceStateSchema.parse({
  workspaceId: "ws_1",
  cwd: "/tmp/project",
  updatedAt: 1,
});
const first = SessionStateSchema.parse({
  sessionId: "ses_1",
  workspaceId: workspace.workspaceId,
  providerId: "claude",
  status: "idle",
  startedAt: 1,
  updatedAt: 1,
});
const second = SessionStateSchema.parse({ ...first, sessionId: "ses_2" });

function ready() {
  return reduceWorkbench(
    reduceWorkbench(initialWorkbench({ ses_1: " first draft ", ses_2: "second draft" }), {
      type: "connected",
      hello,
    }),
    { type: "snapshot", workspaces: [workspace], sessions: [first, second] },
  );
}

describe("workbench user flows", () => {
  it("selects real sessions and preserves separate drafts through navigation", () => {
    let state = ready();
    expect(state.selectedSessionId).toBe(first.sessionId);
    state = reduceWorkbench(state, { type: "select-session", sessionId: second.sessionId });
    state = reduceWorkbench(state, {
      type: "draft",
      sessionId: second.sessionId,
      value: "edited second draft",
    });
    state = reduceWorkbench(state, { type: "select-session", sessionId: first.sessionId });
    expect(state.drafts).toEqual({ ses_1: " first draft ", ses_2: "edited second draft" });
  });

  it("blocks duplicate sends synchronously and keeps the draft until daemon acceptance", () => {
    let state = ready();
    expect(canSend(state)).toBe(true);
    state = reduceWorkbench(state, {
      type: "send",
      sessionId: first.sessionId,
      entryId: "user-1",
      ts: 2,
    });
    const duplicate = reduceWorkbench(state, {
      type: "send",
      sessionId: first.sessionId,
      entryId: "user-2",
      ts: 2,
    });
    expect(duplicate).toBe(state);
    expect(canSend(state)).toBe(false);
    expect(state.drafts.ses_1).toBe(" first draft ");
    state = reduceWorkbench(state, {
      type: "session",
      session: { ...first, status: "running", updatedAt: 2 },
    });
    expect(state.drafts.ses_1).toBe("");
    expect(state.transcripts.ses_1?.[0]?.delivery).toBe("sent");
  });

  it("restores a failed prompt without overwriting a newly edited draft", () => {
    const sent = reduceWorkbench(ready(), {
      type: "send",
      sessionId: first.sessionId,
      entryId: "user-1",
      ts: 2,
    });
    const running = reduceWorkbench(sent, {
      type: "session",
      session: { ...first, status: "running", updatedAt: 2 },
    });
    const failed = reduceWorkbench(running, {
      type: "session",
      session: { ...first, status: "error", updatedAt: 3 },
    });
    expect(failed.drafts.ses_1).toBe(" first draft ");
    expect(failed.transcripts.ses_1?.[0]?.delivery).toBe("failed");
    const edited = reduceWorkbench(running, {
      type: "draft",
      sessionId: first.sessionId,
      value: "a different request",
    });
    expect(
      reduceWorkbench(edited, {
        type: "send-failed",
        sessionId: first.sessionId,
        message: "Provider failed",
      }).drafts.ses_1,
    ).toBe("a different request");
  });

  it("keeps an unconfirmed send blocked after reconnect until the user explicitly dismisses it", () => {
    let state = reduceWorkbench(ready(), {
      type: "send",
      sessionId: first.sessionId,
      entryId: "user-1",
      ts: 2,
    });
    state = reduceWorkbench(state, { type: "disconnected", reconnecting: true });
    expect(state.drafts.ses_1).toBe(" first draft ");
    expect(state.pending.ses_1?.phase).toBe("uncertain");
    state = reduceWorkbench(state, { type: "connected", hello });
    state = reduceWorkbench(state, {
      type: "snapshot",
      workspaces: [workspace],
      sessions: [first, second],
    });
    expect(canSend(state)).toBe(false);
    expect(state.transcripts.ses_1).toHaveLength(1);
    state = reduceWorkbench(state, { type: "dismiss-uncertain", sessionId: first.sessionId });
    expect(canSend(state)).toBe(true);
    expect(state.transcripts.ses_1).toHaveLength(1);
  });

  it("requires a fresh snapshot after a handshake or sync failure", () => {
    let state = reduceWorkbench(ready(), { type: "connected", hello });
    expect(canSend(state)).toBe(false);
    state = reduceWorkbench(state, { type: "sync-failed", message: "Timed out" });
    expect(state.loading).toBe(false);
    expect(canSend(state)).toBe(false);
    expect(state.drafts.ses_1).toBe(" first draft ");
  });

  it("coalesces matching message parts and replaces deltas with the final message", () => {
    let state = ready();
    state = reduceWorkbench(state, {
      type: "event",
      event: {
        type: "message.delta",
        sessionId: first.sessionId,
        partId: "part",
        text: "Hello",
        ts: 2,
      },
    });
    state = reduceWorkbench(state, {
      type: "event",
      event: {
        type: "message.delta",
        sessionId: second.sessionId,
        partId: "part",
        text: "Other session",
        ts: 2,
      },
    });
    state = reduceWorkbench(state, {
      type: "event",
      event: {
        type: "message.delta",
        sessionId: first.sessionId,
        partId: "part",
        text: " world",
        ts: 3,
      },
    });
    state = reduceWorkbench(state, {
      type: "event",
      event: {
        type: "message.final",
        sessionId: first.sessionId,
        partId: "part",
        text: "Hello world!",
        ts: 4,
      },
    });
    expect(state.transcripts.ses_1).toHaveLength(1);
    expect(state.transcripts.ses_1?.[0]).toMatchObject({ text: "Hello world!", streaming: false });
    expect(state.transcripts.ses_2?.[0]).toMatchObject({ text: "Other session", streaming: true });
    state = reduceWorkbench(state, {
      type: "session",
      session: { ...second, status: "idle", updatedAt: second.updatedAt + 1 },
    });
    expect(state.transcripts.ses_2?.[0]).toMatchObject({ text: "Other session", streaming: false });
  });

  it("keeps newer live state over older snapshots and never invents sessions for stray status events", () => {
    let state = reduceWorkbench(ready(), {
      type: "session",
      session: { ...first, status: "running", updatedAt: 5 },
    });
    state = reduceWorkbench(state, {
      type: "snapshot",
      workspaces: [workspace],
      sessions: [first, second],
    });
    expect(state.sessions[0]?.status).toBe("running");
    const stray = reduceWorkbench(state, {
      type: "event",
      event: { type: "status", sessionId: "unknown", status: "running", ts: 6 },
    });
    expect(stray.sessions).toEqual(state.sessions);
  });

  it("clears old server state when daemon identity changes while keeping local drafts", () => {
    const state = reduceWorkbench(ready(), {
      type: "connected",
      hello: { ...hello, serverId: "srv_other" },
    });
    expect(state.sessions).toEqual([]);
    expect(state.selectedSessionId).toBeNull();
    expect(state.drafts.ses_1).toBe(" first draft ");
  });
});

it("replays a saved app once without invoking its entry tool", () => {
  const app = {
    id: crypto.randomUUID(),
    server: "tasks",
    uri: "ui://tasks/list",
    html: "<b>Tasks</b>",
    entry: "list",
    actions: ["complete"],
    arguments: {},
    result: { content: [], structuredContent: { tasks: ["Check charts"] } },
  };
  const event = {
    type: "message.final" as const,
    partId: app.id,
    text: "Tasks",
    sessionId: "s",
    ts: 1,
    app,
  };
  const restored = reduceWorkbench(initialWorkbench(), { type: "restore", replies: [event] });
  const state = reduceWorkbench(restored, { type: "event", event });
  expect(state.transcripts.s?.map((e) => e.app)).toEqual([app]);
});

it("merges two restored visuals with live Markdown once", () => {
  const replies = ["Before", "Chart", "Between", "Calculator", "After"].map((text, ts) => ({
    type: "message.final" as const,
    sessionId: "s",
    partId: String(ts),
    text,
    ts,
    ...(ts % 2 ? { render: { title: text, html: "<button>+</button>", fallback: text } } : {}),
  }));
  let state = initialWorkbench();
  for (const event of replies.slice(3)) state = reduceWorkbench(state, { type: "event", event });
  for (let attempt = 0; attempt < 2; attempt++)
    state = reduceWorkbench(state, { type: "restore", replies });
  expect(state.transcripts.s?.map((e) => e.render?.title ?? e.text)).toEqual([
    "Before",
    "Chart",
    "Between",
    "Calculator",
    "After",
  ]);
});

it("deduplicates a captured gallery on reconnect", () => {
  const media = [{ id: crypto.randomUUID(), mime: "image/png" as const, alt: "Chart" }];
  const event = {
    type: "message.final" as const,
    partId: "gallery",
    text: "Frames",
    sessionId: "s",
    ts: 1,
    media,
  };
  const state = reduceWorkbench(initialWorkbench(), { type: "event", event });
  expect(
    reduceWorkbench(state, { type: "restore", replies: [event] }).transcripts.s?.map(
      (e) => e.media,
    ),
  ).toEqual([media]);
});

it("tracks project_state updates and attaches worker_report to its session", () => {
  let state = ready();
  state = reduceWorkbench(state, {
    type: "project",
    project: {
      projectId: "prj_1",
      name: "Supaplane",
      rootCwd: "/tmp/project",
      coordinatorSessionId: "ses_1",
      contextRevision: 1,
      updatedAt: 5,
    },
  });
  expect(state.projects).toHaveLength(1);
  expect(state.projects[0]?.coordinatorSessionId).toBe("ses_1");

  state = reduceWorkbench(state, {
    type: "report",
    report: {
      reportId: "rep_1",
      sessionId: "ses_1",
      projectId: "prj_1",
      kind: "checkpoint",
      summary: "All checks green",
      commits: [],
      changedFiles: [],
      findings: [],
      verification: [],
      createdAt: 10,
    },
  });
  expect(state.reports).toHaveLength(1);
  expect(state.sessions.find((s) => s.sessionId === "ses_1")?.latestReport?.summary).toBe(
    "All checks green",
  );
});

function workerReport(reportId: string, createdAt: number) {
  return {
    reportId,
    sessionId: "ses_1",
    projectId: "prj_1",
    kind: "checkpoint" as const,
    summary: `Report ${reportId}`,
    commits: [],
    changedFiles: [],
    findings: [],
    verification: [],
    createdAt,
  };
}

it("never lets a late worker_report overwrite a newer latestReport", () => {
  let state = reduceWorkbench(ready(), { type: "report", report: workerReport("rep_new", 20) });
  state = reduceWorkbench(state, { type: "report", report: workerReport("rep_late", 10) });

  const session = state.sessions.find((s) => s.sessionId === "ses_1");
  expect(session?.latestReport?.reportId).toBe("rep_new");
  // History still records both reports, newest arrival first.
  expect(state.reports.map((report) => report.reportId)).toEqual(["rep_late", "rep_new"]);
  expect(session?.updatedAt).toBe(20);

  state = reduceWorkbench(state, { type: "report", report: workerReport("rep_newest", 30) });
  expect(state.sessions.find((s) => s.sessionId === "ses_1")?.latestReport?.reportId).toBe(
    "rep_newest",
  );
});

it("keeps a newer latestReport that arrived on session state", () => {
  const state = reduceWorkbench(ready(), {
    type: "session",
    session: { ...first, latestReport: workerReport("rep_state", 40), updatedAt: 40 },
  });
  const stale = reduceWorkbench(state, { type: "report", report: workerReport("rep_stale", 15) });
  expect(stale.sessions.find((s) => s.sessionId === "ses_1")?.latestReport?.reportId).toBe(
    "rep_state",
  );
  expect(stale.sessions.find((s) => s.sessionId === "ses_1")?.updatedAt).toBe(40);
});

it("records a project.list failure without dropping known projects and clears it on retry", () => {
  const project = {
    projectId: "prj_1",
    name: "Supaplane",
    rootCwd: "/tmp/project",
    coordinatorSessionId: "ses_1",
    contextRevision: 1,
    updatedAt: 5,
  };
  expect(initialWorkbench().projectError).toBeNull();

  let state = reduceWorkbench(ready(), { type: "project", project });
  state = reduceWorkbench(state, { type: "projects-failed", message: "project.list unavailable" });
  expect(state.projectError).toBe("project.list unavailable");
  expect(state.projects).toHaveLength(1);

  // A snapshot without an authoritative project list keeps the failure visible.
  state = reduceWorkbench(state, {
    type: "snapshot",
    workspaces: [workspace],
    sessions: [first, second],
  });
  expect(state.projectError).toBe("project.list unavailable");
  expect(state.projects).toHaveLength(1);

  state = reduceWorkbench(state, {
    type: "projects-loaded",
    projects: [{ ...project, updatedAt: 9 }],
  });
  expect(state.projectError).toBeNull();
  expect(state.projects[0]?.updatedAt).toBe(9);

  // A newer live project update still wins over an older reloaded list.
  state = reduceWorkbench(state, {
    type: "projects-loaded",
    projects: [{ ...project, updatedAt: 6 }],
  });
  expect(state.projects[0]?.updatedAt).toBe(9);
});
