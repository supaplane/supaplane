import { ProjectStateSchema, SessionStateSchema } from "@echohello/protocol";
import { describe, expect, it } from "vitest";

import {
  formatProjectFleetLine,
  formatReportResult,
  formatRouteFeedbackResult,
  formatSpawnResult,
  parseFindingOptions,
  parseVerificationOptions,
  resolveCapabilityEnv,
  summarizeProjectFleet,
} from "./coordination.js";

const project = ProjectStateSchema.parse({
  projectId: "project-1",
  name: "Supaplane",
  rootCwd: "/tmp/supaplane",
  coordinatorSessionId: "coordinator-1",
  updatedAt: 0,
});

function session(sessionId: string, role: string): ReturnType<typeof SessionStateSchema.parse> {
  return SessionStateSchema.parse({
    sessionId,
    workspaceId: `workspace-${sessionId}`,
    providerId: "claude",
    projectId: project.projectId,
    role,
    status: "idle",
    startedAt: 0,
    updatedAt: 0,
  });
}

describe("resolveCapabilityEnv", () => {
  it("returns null when no capability environment is configured", () => {
    expect(resolveCapabilityEnv({})).toBeNull();
    expect(
      resolveCapabilityEnv({ SUPAPLANE_COORDINATION_URL: "  ", SUPAPLANE_CAPABILITY_TOKEN: "" }),
    ).toBeNull();
  });

  it("returns both values when the capability environment is complete", () => {
    expect(
      resolveCapabilityEnv({
        SUPAPLANE_COORDINATION_URL: " http://127.0.0.1:17687/api/coordination/rpc ",
        SUPAPLANE_CAPABILITY_TOKEN: "token-1",
      }),
    ).toEqual({
      url: "http://127.0.0.1:17687/api/coordination/rpc",
      token: "token-1",
    });
  });

  it("refuses to fall back to a master-token client when the environment is incomplete", () => {
    expect(() => resolveCapabilityEnv({ SUPAPLANE_CAPABILITY_TOKEN: "token-1" })).toThrow(
      /SUPAPLANE_COORDINATION_URL is missing/,
    );
    expect(() =>
      resolveCapabilityEnv({ SUPAPLANE_COORDINATION_URL: "http://127.0.0.1:17687/rpc" }),
    ).toThrow(/SUPAPLANE_CAPABILITY_TOKEN is missing/);
  });
});

describe("structured findings and verification", () => {
  it("parses repeatable findings and verification results", () => {
    expect(
      parseFindingOptions([
        '{"severity":"blocker","title":"Race in store","file":"store.ts","line":12,"details":"Two writers."}',
        '{"severity":"suggestion","title":"Rename","details":"Clearer name."}',
      ]),
    ).toEqual([
      {
        severity: "blocker",
        title: "Race in store",
        file: "store.ts",
        line: 12,
        details: "Two writers.",
      },
      { severity: "suggestion", title: "Rename", details: "Clearer name." },
    ]);

    expect(
      parseVerificationOptions(['{"command":"bun test","ok":true,"summary":"42 passed"}']),
    ).toEqual([{ command: "bun test", ok: true, summary: "42 passed" }]);
  });

  it("returns empty arrays when no options are given", () => {
    expect(parseFindingOptions([])).toEqual([]);
    expect(parseVerificationOptions([])).toEqual([]);
  });

  it("reports which repeatable option failed and why", () => {
    expect(() => parseFindingOptions(['{"severity":"blocker"'])).toThrow(
      /--finding #1 is not valid JSON/,
    );
    expect(() =>
      parseFindingOptions([
        '{"severity":"blocker","title":"ok","details":"fine"}',
        '{"severity":"nope","title":"ok","details":"fine"}',
      ]),
    ).toThrow(/--finding #2 does not match the expected shape/);
    expect(() => parseVerificationOptions(['{"command":"bun test"}'])).toThrow(
      /--verification #1 does not match the expected shape/,
    );
  });
});

describe("result formatting", () => {
  it("formats spawn and report results for non-JSON output", () => {
    expect(
      formatSpawnResult({
        session: {
          sessionId: "worker-1",
          providerId: "claude",
          ownership: { branch: "feat/worker" },
        },
        workspace: { cwd: "/tmp/worktrees/worker-1" },
      }),
    ).toBe("worker-1\tclaude\tfeat/worker\t/tmp/worktrees/worker-1");

    expect(
      formatReportResult({
        report: { reportId: "report-1", kind: "checkpoint", summary: "Half done" },
      }),
    ).toBe("report-1\tcheckpoint\tHalf done");
    expect(
      formatRouteFeedbackResult({
        session: { sessionId: "worker-1" },
        delivered: "queued",
        resumed: true,
      }),
    ).toBe("worker-1\tqueued\tresumed=true");
  });

  it("degrades to placeholders for unexpected capability payloads", () => {
    expect(formatSpawnResult(undefined)).toBe("-\t-\t-\t-");
    expect(formatReportResult({})).toBe("-\t-\t-");
    expect(formatRouteFeedbackResult({})).toBe("-\t-\tresumed=false");
  });
});

describe("project fleet summary", () => {
  it("counts workers and reviewers separately", () => {
    const sessions = [
      session("coordinator-1", "coordinator"),
      session("worker-1", "worker"),
      session("worker-2", "worker"),
      session("reviewer-1", "reviewer"),
    ];

    const summary = summarizeProjectFleet(project, sessions);

    expect(summary).toEqual({
      projectId: "project-1",
      name: "Supaplane",
      coordinatorSessionId: "coordinator-1",
      workers: 2,
      reviewers: 1,
    });
    expect(formatProjectFleetLine(summary)).toBe(
      "project-1\tSupaplane\tcoordinator=coordinator-1\tworkers=2\treviewers=1",
    );
  });

  it("ignores sessions from other projects and reports a missing coordinator", () => {
    const other = { ...session("worker-9", "worker"), projectId: "project-2" };

    const summary = summarizeProjectFleet({ ...project, coordinatorSessionId: null }, [other]);

    expect(summary).toMatchObject({ workers: 0, reviewers: 0, coordinatorSessionId: null });
    expect(formatProjectFleetLine(summary)).toBe(
      "project-1\tSupaplane\tcoordinator=-\tworkers=0\treviewers=0",
    );
  });
});
