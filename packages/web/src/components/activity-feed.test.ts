import { describe, expect, it } from "vitest";
import { readVersions } from "../state/session-metadata.js";
import type { SessionState } from "@echohello/protocol";
import { activityFeed, filterActivities, markRead } from "./activity-feed.js";

function run(sessionId: string, status: SessionState["status"], updatedAt: number): SessionState {
  return {
    sessionId,
    providerId: "opencode",
    status,
    workspaceId: "repo",
    startedAt: 1,
    updatedAt,
    forkCount: 0,
    summary: "Earlier reply",
  };
}

const source = {
  sessions: [
    run("a", "running", 10),
    run("b", "waiting", 30),
    run("c", "done", 20),
    run("d", "running", 40),
  ],
  workspaces: [],
  transcripts: {},
};

describe("activity feed", () => {
  it("orders by latest activity and ignores reasoning for previews", () => {
    const rows = activityFeed(
      {
        ...source,
        transcripts: {
          a: [
            { id: "1", kind: "message", text: "New reply", ts: 50 },
            { id: "2", kind: "reasoning", text: "Private", ts: 51 },
          ],
        },
      },
      { a: 10 },
    );
    expect(rows[0]).toMatchObject({
      time: 51,
      unread: true,
      preview: "New reply",
      provider: "OpenCode",
    });
    expect(rows[2]).toMatchObject({
      status: "Needs input",
      preview: "Earlier reply",
      working: false,
    });
  });

  it("combines read and working filters without changing order", () => {
    const rows = activityFeed(source, { a: 10, b: 30 });
    for (const [read, status, ids] of [
      ["All", "Any status", "dbca"],
      ["All", "Working", "da"],
      ["All", "Not working", "bc"],
      ["Read", "Any status", "ba"],
      ["Read", "Working", "a"],
      ["Read", "Not working", "b"],
      ["Unread", "Any status", "dc"],
      ["Unread", "Working", "d"],
      ["Unread", "Not working", "c"],
    ] as const) {
      expect(
        filterActivities(rows, read, status)
          .map((row) => row.session.sessionId)
          .join(""),
      ).toBe(ids);
    }
  });

  it("persists single and bulk reads, then flags newer events", () => {
    const rows = activityFeed(source, {});
    const one = markRead({}, rows.slice(0, 1));
    expect(one).toEqual({ d: 40 });
    const all = markRead(one, rows);
    expect(activityFeed(source, readVersions(JSON.stringify(all))).some((row) => row.unread)).toBe(
      false,
    );
    const changed = activityFeed({ ...source, sessions: [run("d", "done", 41)] }, all);
    expect(changed[0]?.unread).toBe(true);
    expect(markRead(markRead(all, changed), rows).d).toBe(41);
  });

  it("ignores corrupt or unavailable saved reads", () => {
    expect(readVersions("{")).toEqual({});
    expect(readVersions('{"a":10,"b":"30"}')).toEqual({ a: 10 });
    expect(readVersions(null)).toEqual({});
  });
});
