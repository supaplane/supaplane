import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defaultPolicyForRole } from "@echohello/protocol";

import {
  persistedRecordToSessionState,
  SessionRecordStore,
  type PersistedSessionRecord,
} from "./session-record-store.js";

describe("SessionRecordStore", () => {
  let homeDir: string;
  let store: SessionRecordStore;

  beforeEach(async () => {
    homeDir = await mkdtemp(join(tmpdir(), "supaplane-ses-store-"));
    store = new SessionRecordStore(homeDir);
  });

  afterEach(async () => {
    await rm(homeDir, { recursive: true, force: true });
  });

  it("persists records atomically with 0o600 permissions and restores dormant state", async () => {
    const record: PersistedSessionRecord = {
      version: 1,
      sessionId: "ses_worker_1",
      projectId: "prj_abc123",
      workspaceId: "ws_worker_1",
      cwd: "/tmp/wt/worker-1",
      providerId: "claude",
      role: "worker",
      status: "running",
      startedAt: 1000,
      updatedAt: 2000,
      parentSessionId: "ses_coord_1",
      coordinatorSessionId: "ses_coord_1",
      forkCount: 0,
      title: "Build auth",
      ownership: {
        branch: "worker/auth",
        baseRef: "main",
        worktreePath: "/tmp/wt/worker-1",
        lastCommit: "deadbeef",
      },
      policy: defaultPolicyForRole("worker"),
      handle: {
        provider: "claude",
        sessionId: "upstream_1",
        metadata: { cwd: "/tmp/wt/worker-1" },
      },
    };

    await store.save(record);
    const filePath = store.recordPath(record.projectId, record.sessionId);
    const fileStat = await stat(filePath);
    expect(fileStat.mode & 0o777).toBe(0o600);

    const freshStore = new SessionRecordStore(homeDir);
    const found = await freshStore.findBySessionId("ses_worker_1");
    expect(found).toEqual(record);

    const dormantState = persistedRecordToSessionState(found!, { normalizeDormant: true });
    expect(dormantState.status).toBe("idle");
    expect(dormantState.ownership?.branch).toBe("worker/auth");

    await freshStore.delete(record.projectId, record.sessionId);
    expect(await freshStore.load(record.projectId, record.sessionId)).toBeNull();
  });

  it("orders deletion behind in-flight saves so a record cannot reappear", async () => {
    const record: PersistedSessionRecord = {
      version: 1,
      sessionId: "ses_delete_race",
      projectId: "prj_delete_race",
      workspaceId: "ws_delete_race",
      cwd: "/tmp/worker",
      providerId: "claude",
      role: "worker",
      status: "idle",
      startedAt: 1,
      updatedAt: 1,
      forkCount: 0,
    };

    const saves = Array.from({ length: 12 }, (_, updatedAt) =>
      store.save({ ...record, updatedAt }),
    );
    const deletion = store.delete(record.projectId, record.sessionId);
    await Promise.all([...saves, deletion]);

    expect(await store.load(record.projectId, record.sessionId)).toBeNull();
  });
});
