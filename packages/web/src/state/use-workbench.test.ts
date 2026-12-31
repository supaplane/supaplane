import { describe, expect, it } from "vitest";
import {
  interruptWorker,
  requestProjects,
  requestReview,
  steerWorker,
  stopWorker,
  type WorkerClient,
} from "./use-workbench.js";

type Method = "messageWorker" | "interruptWorker" | "stopWorker" | "spawnReviewer";

interface Recorder {
  client: WorkerClient;
  calls: Array<{ method: Method; args: unknown }>;
}

function recorder(behaviour: Partial<Record<Method, () => Promise<unknown>>> = {}): Recorder {
  const calls: Array<{ method: Method; args: unknown }> = [];
  const record = (method: Method) => async (args: unknown) => {
    calls.push({ method, args });
    const handler = behaviour[method];
    return handler ? handler() : {};
  };
  return {
    calls,
    client: {
      messageWorker: record("messageWorker"),
      interruptWorker: record("interruptWorker"),
      stopWorker: record("stopWorker"),
      spawnReviewer: record("spawnReviewer"),
    },
  };
}

const project = {
  projectId: "prj_1",
  name: "Supaplane",
  rootCwd: "/tmp/project",
  contextRevision: 1,
  updatedAt: 5,
};

describe("worker actions", () => {
  it("sends one steer RPC and resolves with nothing", async () => {
    const { client, calls } = recorder();
    await expect(steerWorker(client, "ses_1", "keep going")).resolves.toBeUndefined();
    expect(calls).toEqual([
      {
        method: "messageWorker",
        args: { sessionId: "ses_1", prompt: "keep going", mode: "auto", attachments: [] },
      },
    ]);
  });

  it("rejects with the daemon error instead of swallowing it, without resubmitting", async () => {
    const failure = new Error("worker is not steerable");
    const { client, calls } = recorder({ messageWorker: () => Promise.reject(failure) });
    await expect(steerWorker(client, "ses_1", "keep going")).rejects.toBe(failure);
    expect(calls).toHaveLength(1);
  });

  it("wraps a non-Error rejection in a useful Error", async () => {
    const { client } = recorder({ interruptWorker: () => Promise.reject("socket closed") });
    await expect(interruptWorker(client, "ses_1")).rejects.toThrow(/could not interrupt/);
  });

  it("interrupts and stops a worker with a single RPC each", async () => {
    const interrupted = recorder();
    await expect(interruptWorker(interrupted.client, "ses_1")).resolves.toBeUndefined();
    expect(interrupted.calls).toEqual([{ method: "interruptWorker", args: "ses_1" }]);

    const stopped = recorder();
    await expect(stopWorker(stopped.client, "ses_1")).resolves.toBeUndefined();
    expect(stopped.calls).toEqual([
      {
        method: "stopWorker",
        args: { sessionId: "ses_1", removeWorktree: false, deleteBranch: false },
      },
    ]);

    const removing = recorder();
    await stopWorker(removing.client, "ses_1", true);
    expect(removing.calls[0]?.args).toEqual({
      sessionId: "ses_1",
      removeWorktree: true,
      deleteBranch: false,
    });
  });

  it("rejects when stopping a worker fails", async () => {
    const failure = new Error("session already stopped");
    const { client, calls } = recorder({ stopWorker: () => Promise.reject(failure) });
    await expect(stopWorker(client, "ses_1")).rejects.toBe(failure);
    expect(calls).toHaveLength(1);
  });

  it("requires an explicit provider to review with", async () => {
    const { client, calls } = recorder();
    await expect(requestReview(client, "ses_1", "")).rejects.toThrow(/provider/i);
    expect(calls).toHaveLength(0);
  });

  it("spawns a reviewer for the chosen provider and rejects on daemon failure", async () => {
    const { client, calls } = recorder();
    await expect(requestReview(client, "ses_1", "claude")).resolves.toBeUndefined();
    expect(calls).toEqual([
      { method: "spawnReviewer", args: { targetSessionId: "ses_1", providerId: "claude" } },
    ]);

    const failure = new Error("no reviewer capacity");
    const failing = recorder({ spawnReviewer: () => Promise.reject(failure) });
    await expect(requestReview(failing.client, "ses_1", "claude")).rejects.toBe(failure);
    expect(failing.calls).toHaveLength(1);
  });
});

describe("project loading", () => {
  it("reports a failed project.list instead of degrading to an empty list", async () => {
    const result = await requestProjects(
      () => Promise.reject(new Error("project.list unavailable")),
      true,
    );
    expect(result).toEqual({ projects: [], error: "project.list unavailable" });
  });

  it("reports a malformed project.list payload", async () => {
    const result = await requestProjects(async () => ({ projects: "nope" }), true);
    expect(result.projects).toEqual([]);
    expect(result.error).toBeTruthy();
  });

  it("returns parsed projects on success", async () => {
    const requested: string[] = [];
    const result = await requestProjects(async (rpc) => {
      requested.push(rpc);
      return { projects: [project] };
    }, true);
    expect(requested).toEqual(["project.list"]);
    expect(result.error).toBeNull();
    expect(result.projects).toHaveLength(1);
    expect(result.projects[0]?.projectId).toBe("prj_1");
  });

  it("skips the RPC when the daemon has no coordination capability", async () => {
    let calls = 0;
    const result = await requestProjects(async () => {
      calls += 1;
      return { projects: [project] };
    }, false);
    expect(calls).toBe(0);
    expect(result).toEqual({ projects: [], error: null });
  });
});
