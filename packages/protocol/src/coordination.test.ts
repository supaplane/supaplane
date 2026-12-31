import { describe, expect, it } from "vitest";

import {
  CoordinatorEnsureArgsSchema,
  defaultPolicyForRole,
  ProjectStateSchema,
  ReviewerSpawnArgsSchema,
  WORKER_REPORT_SUMMARY_MAX_BYTES,
  WorkerReportSchema,
  WorkerRouteFeedbackArgsSchema,
  WorkerSpawnArgsSchema,
} from "./coordination.js";
import {
  EnvelopeSchema,
  ServerEnvelopeSchema,
  SessionStateSchema,
  WorkspaceStateSchema,
} from "./messages.js";

const FIXED_TS = 1719446400000;

describe("coordination protocol schemas", () => {
  it("builds strict default policies for every role", () => {
    expect(defaultPolicyForRole("coordinator")).toEqual({
      executionMode: "coordination_only",
      allowFileEdits: false,
      allowShell: false,
      allowDelegation: true,
    });
    expect(defaultPolicyForRole("reviewer")).toEqual({
      executionMode: "read_only",
      allowFileEdits: false,
      allowShell: false,
      allowDelegation: false,
    });
    expect(defaultPolicyForRole("worker")).toEqual({
      executionMode: "read_write",
      allowFileEdits: true,
      allowShell: true,
      allowDelegation: false,
    });
    expect(defaultPolicyForRole("standalone")).toEqual({
      executionMode: "read_write",
      allowFileEdits: true,
      allowShell: true,
      allowDelegation: false,
    });
  });

  it("enforces the 1 KiB UTF-8 byte cap on worker report summaries", () => {
    const valid = WorkerReportSchema.parse({
      reportId: "rep_1",
      sessionId: "ses_worker",
      projectId: "prj_1234",
      coordinatorSessionId: "ses_coord",
      kind: "checkpoint",
      summary: "a".repeat(WORKER_REPORT_SUMMARY_MAX_BYTES),
      createdAt: FIXED_TS,
    });
    expect(valid.commits).toEqual([]);
    expect(valid.findings).toEqual([]);

    expect(() =>
      WorkerReportSchema.parse({
        reportId: "rep_2",
        sessionId: "ses_worker",
        projectId: "prj_1234",
        kind: "done",
        summary: "a".repeat(WORKER_REPORT_SUMMARY_MAX_BYTES + 1),
        createdAt: FIXED_TS,
      }),
    ).toThrow();

    // Multi-byte UTF-8 characters must be bounded by byte length, not code units.
    expect(() =>
      WorkerReportSchema.parse({
        reportId: "rep_3",
        sessionId: "ses_worker",
        projectId: "prj_1234",
        kind: "done",
        summary: "é".repeat(600),
        createdAt: FIXED_TS,
      }),
    ).toThrow();
  });

  it("keeps WorkspaceState and SessionState backward-compatible and providerActivity orthogonal", () => {
    const legacyWorkspace = WorkspaceStateSchema.parse({
      workspaceId: "ws_1",
      cwd: "/repo",
      updatedAt: FIXED_TS,
    });
    expect(legacyWorkspace.projectId).toBeUndefined();
    expect(legacyWorkspace.kind).toBeUndefined();

    const coordinatedWorkspace = WorkspaceStateSchema.parse({
      workspaceId: "ws_2",
      cwd: "/home/user/.supaplane/worktrees/prj_1/worker-a",
      kind: "worktree",
      projectId: "prj_1",
      parentWorkspaceId: "ws_1",
      managedByDaemon: true,
      branch: "worker/feature-a",
      updatedAt: FIXED_TS,
    });
    expect(coordinatedWorkspace.kind).toBe("worktree");
    expect(coordinatedWorkspace.managedByDaemon).toBe(true);

    const session = SessionStateSchema.parse({
      sessionId: "ses_w1",
      workspaceId: "ws_2",
      projectId: "prj_1",
      providerId: "claude",
      role: "worker",
      status: "running",
      startedAt: FIXED_TS,
      updatedAt: FIXED_TS,
      parentSessionId: "ses_coord",
      coordinatorSessionId: "ses_coord",
      ownership: {
        taskId: "task-1",
        branch: "worker/feature-a",
        baseRef: "main",
        worktreePath: "/home/user/.supaplane/worktrees/prj_1/worker-a",
      },
      policy: defaultPolicyForRole("worker"),
      providerActivity: {
        selectedBindingId: "b1",
        bindings: [
          {
            bindingId: "b1",
            providerId: "claude",
            participating: true,
            working: true,
            approvals: 0,
            recoverable: false,
          },
        ],
      },
    });
    expect(session.role).toBe("worker");
    expect(session.providerActivity?.selectedBindingId).toBe("b1");
  });

  it("parses project_state and worker_report envelopes cleanly", () => {
    const project = ProjectStateSchema.parse({
      projectId: "prj_abc",
      name: "supaplane",
      rootCwd: "/repo",
      gitCommonDir: "/repo/.git",
      coordinatorSessionId: "ses_coord",
      updatedAt: FIXED_TS,
    });
    const projectFrame = { event: { kind: "project_state" as const, project } };
    expect(EnvelopeSchema.parse(projectFrame)).toStrictEqual(projectFrame);
    expect(ServerEnvelopeSchema.parse(projectFrame)).toStrictEqual(projectFrame);

    const report = WorkerReportSchema.parse({
      reportId: "rep_9",
      sessionId: "ses_rev",
      projectId: "prj_abc",
      coordinatorSessionId: "ses_coord",
      kind: "done",
      summary: "Found 1 blocker in auth middleware",
      findings: [
        {
          severity: "blocker",
          title: "Missing token check",
          file: "src/auth.ts",
          line: 42,
          details: "Empty token is accepted when header is absent.",
        },
      ],
      createdAt: FIXED_TS,
    });
    const reportFrame = { event: { kind: "worker_report" as const, report } };
    expect(EnvelopeSchema.parse(reportFrame)).toStrictEqual(reportFrame);
    expect(ServerEnvelopeSchema.parse(reportFrame)).toStrictEqual(reportFrame);
  });

  it("validates coordination RPC argument schemas", () => {
    expect(() => CoordinatorEnsureArgsSchema.parse({ providerId: "claude" })).toThrow();
    expect(
      CoordinatorEnsureArgsSchema.parse({ rootCwd: "/repo", providerId: "claude" }).rootCwd,
    ).toBe("/repo");

    expect(() => WorkerSpawnArgsSchema.parse({ providerId: "claude" })).toThrow();
    expect(
      WorkerSpawnArgsSchema.parse({ projectId: "prj_1", providerId: "opencode" }).providerId,
    ).toBe("opencode");

    expect(() => WorkerRouteFeedbackArgsSchema.parse({ sessionId: "ses_w1" })).toThrow();
    expect(
      WorkerRouteFeedbackArgsSchema.parse({
        sessionId: "ses_w1",
        feedback: "Fix the failing unit test",
      }).mode,
    ).toBe("auto");

    expect(
      ReviewerSpawnArgsSchema.parse({ targetSessionId: "ses_w1", providerId: "cursor" })
        .targetSessionId,
    ).toBe("ses_w1");
  });
});
