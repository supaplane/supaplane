import { describe, expect, it } from "vitest";
import { initialWorkbench, type WorkbenchState } from "./workbench.js";
import { readArchive, searchLibrary, splitSessions } from "./session-library.js";

function sample(): WorkbenchState {
  return {
    ...initialWorkbench(),
    workspaces: [
      {
        workspaceId: "project",
        cwd: "/work/rocket",
        branch: "fix/logging",
        dirty: false,
        updatedAt: 10,
        freshness: "active",
      },
    ],
    sessions: [
      {
        workspaceId: "project",
        sessionId: "run",
        providerId: "claude",
        title: "Review logs",
        status: "done",
        startedAt: 10,
        updatedAt: 20,
        forkCount: 0,
      },
    ],
    transcripts: {
      run: [{ kind: "message", text: "Fixed the Windows path separator", id: "1", ts: 16 }],
    },
  };
}

describe("global search", () => {
  it("excludes reasoning, tool output and rendered messages", () => {
    const state = sample();
    state.transcripts.run = [
      { id: "a", kind: "reasoning", text: "private", ts: 10 },
      { id: "b", kind: "tool", text: "private", ts: 11 },
      {
        id: "c",
        kind: "message",
        text: "private",
        ts: 12,
        render: { title: "Card", html: "<p>private</p>", fallback: "private" },
      },
    ];
    expect(searchLibrary(state, "private")).toEqual([]);
  });
  it("matches projects by branch and sessions by metadata and transcript", () => {
    const state = sample();
    expect(searchLibrary(state, "fix/logging").map((hit) => hit.id)).toEqual(["project"]);
    expect(searchLibrary(state, "rocket  CLAUDE").map((hit) => hit.id)).toEqual(["run"]);
    expect(searchLibrary(state, "separator windows")[0]?.detail).toContain("Windows");
    expect(searchLibrary(state, "").map((hit) => hit.id)).toEqual(["run", "project"]);
    expect(searchLibrary(state, "absent")).toEqual([]);
  });
});

describe("archive", () => {
  it("only hides the exact inactive version and keeps session data intact", () => {
    const state = sample();
    const archive = readArchive('{"run":20}');
    expect(splitSessions(state, archive)).toEqual({ visible: [], archived: state.sessions });
    expect(splitSessions(state, { run: 19 }).visible).toEqual(state.sessions);
    expect(state.transcripts.run).toHaveLength(1);
    state.pending.run = { entryId: "1", draft: "follow-up", phase: "uncertain" };
    expect(splitSessions(state, archive).visible).toEqual(state.sessions);
  });
  it.each(["waiting", "running"] as const)("never hides %s work", (status) => {
    const state = sample();
    state.sessions = state.sessions.map((item) => ({ ...item, status }));
    expect(splitSessions(state, { run: 20 }).visible).toEqual(state.sessions);
  });
  it("ignores corrupt archive data", () => {
    expect(readArchive("{")).toEqual({});
    expect(readArchive('{"run":"20","other":5}')).toEqual({ other: 5 });
  });
});
