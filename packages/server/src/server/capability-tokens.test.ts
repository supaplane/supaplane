import { describe, expect, it } from "vitest";

import {
  assertCapabilityAllowed,
  assertNoAgentChosenMode,
  assertWorkerNamespaceBranch,
  CapabilityTokenStore,
} from "./capability-tokens.js";

describe("CapabilityTokenStore & ACLs", () => {
  it("issues cap_<32B> tokens and enforces role ACLs", () => {
    const store = new CapabilityTokenStore();
    const coord = store.issue({
      sessionId: "ses_coord",
      projectId: "prj_1",
      role: "coordinator",
    });
    const worker = store.issue({
      sessionId: "ses_w1",
      projectId: "prj_1",
      role: "worker",
      coordinatorSessionId: "ses_coord",
    });
    const reviewer = store.issue({
      sessionId: "ses_r1",
      projectId: "prj_1",
      role: "reviewer",
      coordinatorSessionId: "ses_coord",
    });

    expect(coord.token).toMatch(/^cap_[A-Za-z0-9_-]{43}$/);
    expect(store.verify(coord.token)).toEqual(coord);
    expect(store.verify("not-a-cap-token")).toBeUndefined();

    // Coordinator can manage workers in its project, cannot submit worker reports or cross projects
    expect(() =>
      assertCapabilityAllowed(coord, "worker.spawn", { projectId: "prj_1" }),
    ).not.toThrow();
    expect(() =>
      assertCapabilityAllowed(coord, "reviewer.spawn", { projectId: "prj_1" }),
    ).not.toThrow();
    expect(() =>
      assertCapabilityAllowed(coord, "worker.spawn", { projectId: "prj_other" }),
    ).toThrow(/scoped to project/);
    expect(() => assertCapabilityAllowed(coord, "worker.report", {})).toThrow(/cannot invoke/);

    // Worker can report only on itself
    expect(() =>
      assertCapabilityAllowed(worker, "worker.report", { sessionId: "ses_w1" }),
    ).not.toThrow();
    expect(() => assertCapabilityAllowed(worker, "worker.report", { sessionId: "ses_w2" })).toThrow(
      /own session/,
    );
    expect(() => assertCapabilityAllowed(worker, "worker.spawn", {})).toThrow(/cannot invoke/);
    expect(() => assertCapabilityAllowed(worker, "worker.stop", { sessionId: "ses_w1" })).toThrow(
      /cannot invoke/,
    );

    // Reviewer can report findings only on itself
    expect(() =>
      assertCapabilityAllowed(reviewer, "worker.report", { sessionId: "ses_r1" }),
    ).not.toThrow();
    expect(() => assertCapabilityAllowed(reviewer, "worker.routeFeedback", {})).toThrow(
      /cannot invoke/,
    );

    store.revokeBySession("ses_w1");
    expect(store.verify(worker.token)).toBeUndefined();
    expect(store.size).toBe(2);

    store.revokeAll();
    expect(store.size).toBe(0);
  });

  it("restricts spawned branches and permission modes for token callers", () => {
    const store = new CapabilityTokenStore();
    const grant = store.issue({ sessionId: "ses_coord", projectId: "prj_1", role: "coordinator" });

    expect(() => assertWorkerNamespaceBranch("worker/topic/task")).not.toThrow();
    expect(() => assertWorkerNamespaceBranch(undefined)).not.toThrow();
    for (const branch of ["feature/task", "worker/", "worker/../main", "worker/-option"]) {
      expect(() => assertWorkerNamespaceBranch(branch)).toThrow(/worker\//);
    }

    expect(() => assertNoAgentChosenMode(undefined, "default")).not.toThrow();
    expect(() => assertNoAgentChosenMode(grant, undefined)).not.toThrow();
    expect(() => assertNoAgentChosenMode(grant, "bypassPermissions")).toThrow(/cannot choose/);
  });
});
