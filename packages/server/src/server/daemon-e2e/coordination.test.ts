import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SupaplaneClient } from "@echohello/client";
import type { ServerEvent, WorkerReport } from "@echohello/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { startDaemon, type DaemonHandle } from "../../daemon.js";
import { coordinationBaseUrl } from "../coordination-service.js";
import type {
  AgentClient,
  AgentEventSink,
  AgentSession,
  AgentSessionHandle,
  CreateSessionArgs,
  ResumeSessionArgs,
} from "../agent/agent-sdk-types.js";

interface RecordedSession {
  upstreamId: string;
  cwd: string;
  env: Record<string, string> | undefined;
  policy: CreateSessionArgs["policy"];
  prompts: string[];
  steered: string[];
  aborted: number;
  resumed: boolean;
  emit: AgentEventSink;
  finishTurn: () => void;
}

class MockCoordinationProvider implements AgentClient {
  readonly providerId: string;
  readonly #supportsSteer: boolean;
  readonly #autoFinish: boolean;
  readonly #mutateOnPrompt: boolean;
  readonly sessions = new Map<string, RecordedSession>();
  #counter = 0;

  constructor(options: {
    id: string;
    supportsSteer?: boolean;
    autoFinish?: boolean;
    mutateOnPrompt?: boolean;
  }) {
    this.providerId = options.id;
    this.#supportsSteer = options.supportsSteer ?? true;
    this.#autoFinish = options.autoFinish ?? true;
    this.#mutateOnPrompt = options.mutateOnPrompt ?? false;
  }

  createSession(args: CreateSessionArgs, emit: AgentEventSink): Promise<AgentSessionHandle> {
    const upstreamId = `${this.providerId}_up_${++this.#counter}`;
    return Promise.resolve(this.#make(upstreamId, args.cwd, args.env, args.policy, false, emit));
  }

  resumeSession(args: ResumeSessionArgs, emit: AgentEventSink): Promise<AgentSessionHandle> {
    return Promise.resolve(
      this.#make(args.handle.sessionId, args.cwd, args.env, args.policy, true, emit),
    );
  }

  listModels() {
    return Promise.resolve([]);
  }

  listModes() {
    return Promise.resolve([]);
  }

  listImportableSessions() {
    return Promise.resolve([]);
  }

  #make(
    upstreamId: string,
    cwd: string,
    env: Record<string, string> | undefined,
    policy: CreateSessionArgs["policy"],
    resumed: boolean,
    emit: AgentEventSink,
  ): AgentSessionHandle {
    const recorded: RecordedSession = {
      upstreamId,
      cwd,
      env,
      policy,
      prompts: [],
      steered: [],
      aborted: 0,
      resumed,
      emit,
      finishTurn: () => {
        emit({ type: "status", status: "idle", ts: Date.now() });
      },
    };
    this.sessions.set(upstreamId, recorded);

    const session: AgentSession = {
      send: async (prompt: string) => {
        recorded.prompts.push(prompt);
        if (this.#mutateOnPrompt) {
          await writeFile(join(cwd, "unexpected-edit.txt"), "mutated during read-only turn\n");
        }
        emit({
          type: "message.final",
          partId: `part_${recorded.prompts.length}`,
          text: `ack:${prompt.slice(0, 32)}`,
          ts: Date.now(),
        });
        if (this.#autoFinish) {
          emit({ type: "status", status: "idle", ts: Date.now() });
        }
      },
      ...(this.#supportsSteer
        ? {
            steer: (prompt: string) => {
              recorded.steered.push(prompt);
              return Promise.resolve();
            },
          }
        : {}),
      abort: () => {
        recorded.aborted += 1;
        emit({ type: "status", status: "idle", ts: Date.now() });
        return Promise.resolve();
      },
      dispose: () => Promise.resolve(),
    };

    return {
      session,
      handle: {
        provider: this.providerId,
        sessionId: upstreamId,
        metadata: { cwd },
      },
    };
  }
}

function initGitRepo(dir: string): void {
  execFileSync("git", ["init", "-b", "main", dir]);
  execFileSync("git", ["-C", dir, "config", "user.email", "test@example.com"]);
  execFileSync("git", ["-C", dir, "config", "user.name", "Test"]);
  execFileSync("git", ["-C", dir, "config", "commit.gpgsign", "false"]);
  execFileSync("git", ["-C", dir, "commit", "--allow-empty", "-m", "initial commit"]);
}

async function connectClient(
  port: number,
  clientId: string,
  authToken?: string,
  topics: string[] = ["*"],
): Promise<SupaplaneClient> {
  const client = new SupaplaneClient({
    endpoint: `ws://127.0.0.1:${port}`,
    clientId,
    clientType: "cli",
    reconnect: false,
    ...(authToken !== undefined ? { authToken } : {}),
  });
  await client.connect();
  client.sendCommand({ type: "subscribe", topics });
  await new Promise((resolve) => setTimeout(resolve, 10));
  return client;
}

describe("daemon e2e: project-level coordinator & parallel workers", () => {
  let rootDir: string;
  let supaplaneHome: string;
  let repoDir: string;
  let daemon: DaemonHandle | undefined;
  let clients: SupaplaneClient[] = [];

  beforeEach(async () => {
    rootDir = await mkdtemp(join(tmpdir(), "supaplane-e2e-coord-"));
    supaplaneHome = join(rootDir, "home");
    repoDir = join(rootDir, "project-alpha");
    initGitRepo(repoDir);
    await writeFile(join(repoDir, "README.md"), "# Alpha\n", "utf8");
    execFileSync("git", ["-C", repoDir, "add", "README.md"]);
    execFileSync("git", ["-C", repoDir, "commit", "-m", "add readme"]);
    clients = [];
  });

  afterEach(async () => {
    for (const c of clients) c.close();
    clients = [];
    if (daemon !== undefined) {
      await daemon.stop();
      daemon = undefined;
    }
    await rm(rootDir, { recursive: true, force: true });
  });

  async function bootDaemon(
    providers: AgentClient[],
    authToken = "master-secret-token",
  ): Promise<{ daemon: DaemonHandle; port: number }> {
    const started = await startDaemon({
      config: {
        listenHost: "127.0.0.1",
        listenPort: 0,
        logLevel: "error",
        daemonAuthToken: authToken,
      },
      supaplaneHome,
    });
    for (const provider of providers) {
      started.agentManager.registerProvider(provider);
    }
    daemon = started;
    const { port } = started.httpServer.address() as AddressInfo;
    return { daemon: started, port };
  }

  it("runs isolated coordinator, heterogeneous parallel workers, capability-token ACLs, steering/queueing, and compact reports", async () => {
    const providerA = new MockCoordinationProvider({
      id: "mock-claude",
      supportsSteer: true,
      autoFinish: false,
    });
    const providerB = new MockCoordinationProvider({
      id: "mock-opencode",
      supportsSteer: false,
      autoFinish: false,
    });
    const coordProvider = new MockCoordinationProvider({
      id: "mock-coord",
      supportsSteer: true,
      autoFinish: true,
    });

    const { port } = await bootDaemon([coordProvider, providerA, providerB]);
    const client = await connectClient(port, "coord-ui", "master-secret-token");
    clients.push(client);

    // 1. Handshake advertises coordination + worktrees capabilities
    expect(client.helloAck?.capabilities.coordination).toBe(true);
    expect(client.helloAck?.capabilities.worktrees).toBe(true);

    const receivedReports: WorkerReport[] = [];
    client.onWorkerReport((report) => receivedReports.push(report));

    // 2. Ensure coordinator runs in isolated coordinator-cwd/ (zero feature files!)
    const ensured = await client.ensureCoordinator({
      rootCwd: repoDir,
      providerId: "mock-coord",
      title: "Alpha coordinator",
    });
    expect(ensured.project.projectId).toMatch(/^prj_[a-f0-9]{16}$/);
    expect(ensured.session.role).toBe("coordinator");
    expect(ensured.session.policy?.executionMode).toBe("coordination_only");
    expect(ensured.workspace.cwd).toBe(
      join(supaplaneHome, "projects", ensured.project.projectId, "coordinator-cwd"),
    );
    expect(await readdir(ensured.workspace.cwd)).toEqual([]);

    const coordRec = [...coordProvider.sessions.values()][0]!;
    expect(coordRec.env?.SUPAPLANE_CAPABILITY_TOKEN).toMatch(/^cap_/);
    expect(coordRec.env?.SUPAPLANE_DAEMON_AUTH_TOKEN).toBeUndefined();
    expect(coordRec.env?.SUPAPLANE_AUTH_TOKEN).toBeUndefined();

    // 3. Spawn two parallel workers across heterogeneous providers on separate managed worktrees
    const [workerA, workerB] = await Promise.all([
      client.spawnWorker({
        projectId: ensured.project.projectId,
        coordinatorSessionId: ensured.session.sessionId,
        providerId: "mock-claude",
        branch: "worker/api-layer",
        taskId: "api",
      }),
      client.spawnWorker({
        projectId: ensured.project.projectId,
        coordinatorSessionId: ensured.session.sessionId,
        providerId: "mock-opencode",
        branch: "worker/ui-layer",
        taskId: "ui",
      }),
    ]);

    expect(workerA.session.role).toBe("worker");
    expect(workerB.session.role).toBe("worker");
    expect(workerA.workspace.cwd).not.toBe(workerB.workspace.cwd);
    expect(workerA.workspace.cwd).toContain(join(supaplaneHome, "worktrees"));
    expect(workerB.workspace.cwd).toContain(join(supaplaneHome, "worktrees"));
    expect(workerA.session.ownership?.branch).toBe("worker/api-layer");
    expect(workerB.session.ownership?.branch).toBe("worker/ui-layer");

    const recA = [...providerA.sessions.values()][0]!;
    const recB = [...providerB.sessions.values()][0]!;
    const workerAToken = recA.env!.SUPAPLANE_CAPABILITY_TOKEN!;
    const coordToken = coordRec.env!.SUPAPLANE_CAPABILITY_TOKEN!;
    const rpcUrl = recA.env!.SUPAPLANE_COORDINATION_URL!;
    const mcpUrl = recA.env!.SUPAPLANE_MCP_URL!;

    // 4. Capability token ACLs via loopback HTTP RPC & MCP bridge
    // Worker A can submit report on itself via capability token without master auth token
    const okReportRes = await fetch(rpcUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${workerAToken}`,
      },
      body: JSON.stringify({
        rpc: "worker.report",
        args: {
          kind: "checkpoint",
          summary: "Implemented API route and unit tests",
          changedFiles: ["src/api.ts"],
        },
      }),
    });
    expect(okReportRes.status).toBe(200);
    const okReportJson = (await okReportRes.json()) as {
      ok: boolean;
      result: { report: WorkerReport };
    };
    expect(okReportJson.ok).toBe(true);
    expect(okReportJson.result.report.sessionId).toBe(workerA.session.sessionId);

    // Compact report was delivered to coordinator (<= 1 KiB) and broadcast to client
    expect(coordRec.prompts.length).toBe(1);
    expect(coordRec.prompts[0]).toContain("[worker_report:checkpoint]");
    expect(new TextEncoder().encode(coordRec.prompts[0]!).length).toBeLessThanOrEqual(1024);
    expect(receivedReports.some((r) => r.reportId === okReportJson.result.report.reportId)).toBe(
      true,
    );

    // Worker A cannot report on Worker B or spawn/stop workers
    const crossReportRes = await fetch(rpcUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${workerAToken}`,
      },
      body: JSON.stringify({
        rpc: "worker.report",
        args: { sessionId: workerB.session.sessionId, kind: "done", summary: "spoofed" },
      }),
    });
    expect(crossReportRes.status).toBe(403);

    const spawnDeniedRes = await fetch(rpcUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${workerAToken}`,
      },
      body: JSON.stringify({
        rpc: "worker.spawn",
        args: { projectId: ensured.project.projectId, providerId: "mock-claude" },
      }),
    });
    expect(spawnDeniedRes.status).toBe(403);

    // Coordinator MCP tools/list exposes coordinator tools only (no worker_report)
    const mcpListRes = await fetch(mcpUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${coordToken}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    const mcpListJson = (await mcpListRes.json()) as {
      result: { tools: { name: string }[] };
    };
    const toolNames = mcpListJson.result.tools.map((t) => t.name);
    expect(toolNames).toContain("worker_spawn");
    expect(toolNames).toContain("reviewer_spawn");
    expect(toolNames).not.toContain("worker_report");

    // Coordinator tokens are scoped to the sessions they supervise in their own project
    const coordRpc = async (rpc: string, args: unknown) => {
      const res = await fetch(rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${coordToken}` },
        body: JSON.stringify({ rpc, args }),
      });
      return {
        status: res.status,
        json: (await res.json()) as {
          ok: boolean;
          result?: unknown;
          error?: { code: string };
        },
      };
    };
    const listed = await coordRpc("project.list", {});
    expect(listed.status).toBe(200);
    expect(
      (listed.json.result as { projects: { projectId: string }[] }).projects.map(
        (p) => p.projectId,
      ),
    ).toEqual([ensured.project.projectId]);
    expect((await coordRpc("worker.interrupt", { sessionId: "ses_unknownsession" })).status).toBe(
      403,
    );
    expect((await coordRpc("worker.stop", { sessionId: ensured.session.sessionId })).status).toBe(
      403,
    );
    expect(
      (
        await coordRpc("worker.spawn", {
          providerId: "mock-claude",
          modeId: "bypassPermissions",
        })
      ).status,
    ).toBe(403);
    const invalidSpawn = await coordRpc("worker.spawn", { providerId: "" });
    expect(invalidSpawn.status).toBe(400);
    expect(invalidSpawn.json.error?.code).toBe("bad_request");

    // 5. Live steering (providerA) vs fallback steering queue (providerB) + interrupt
    const firstA = await client.messageWorker({
      sessionId: workerA.session.sessionId,
      prompt: "start task A",
      mode: "auto",
      attachments: [],
    });
    expect(firstA.delivered).toBe("sent");
    const steeredA = await client.messageWorker({
      sessionId: workerA.session.sessionId,
      prompt: "also export helper",
      mode: "steer",
      attachments: [],
    });
    expect(steeredA.delivered).toBe("steered");
    expect(recA.steered).toEqual(["also export helper"]);

    const firstB = await client.messageWorker({
      sessionId: workerB.session.sessionId,
      prompt: "start task B",
      mode: "auto",
      attachments: [],
    });
    expect(firstB.delivered).toBe("sent");
    const queuedB = await client.messageWorker({
      sessionId: workerB.session.sessionId,
      prompt: "queued follow-up for B",
      mode: "auto",
      attachments: [],
    });
    expect(queuedB.delivered).toBe("queued");
    expect(queuedB.queueDepth).toBe(1);

    // Completing task B automatically drains the queued prompt
    recB.finishTurn();
    await new Promise((r) => setTimeout(r, 30));
    expect(recB.prompts).toContain("queued follow-up for B");

    // Interrupt aborts running worker A
    await client.interruptWorker(workerA.session.sessionId);
    expect(recA.aborted).toBe(1);

    // Stop worker B with worktree cleanup removes its managed worktree
    await client.stopWorker({
      sessionId: workerB.session.sessionId,
      removeWorktree: true,
      deleteBranch: true,
    });
    expect(existsSync(workerB.workspace.cwd)).toBe(false);

    // The coordinator's own token can still act on the worker it supervises
    expect(
      (await coordRpc("worker.interrupt", { sessionId: workerA.session.sessionId })).status,
    ).toBe(200);
    expect(recA.aborted).toBe(2);
  });

  it("caps parallel worker spawns and keeps agents off non-worker branches", async () => {
    const coordProvider = new MockCoordinationProvider({
      id: "mock-coord",
      supportsSteer: true,
      autoFinish: true,
    });
    const workerProvider = new MockCoordinationProvider({
      id: "mock-worker",
      supportsSteer: false,
      autoFinish: false,
    });
    const { port } = await bootDaemon([coordProvider, workerProvider]);
    const client = await connectClient(port, "limits-ui", "master-secret-token");
    clients.push(client);

    const ensured = await client.ensureCoordinator({
      rootCwd: repoDir,
      providerId: "mock-coord",
      maxConcurrentWorkers: 1,
    });
    const spawns = await Promise.allSettled(
      ["feature/shared-a", "feature/shared-b"].map((branch) =>
        client.spawnWorker({
          projectId: ensured.project.projectId,
          coordinatorSessionId: ensured.session.sessionId,
          providerId: "mock-worker",
          branch,
        }),
      ),
    );
    const spawned = spawns.flatMap((result) =>
      result.status === "fulfilled" ? [result.value] : [],
    );
    expect(spawned).toHaveLength(1);
    expect(spawns.filter((result) => result.status === "rejected")).toHaveLength(1);

    const worker = spawned[0]!;
    const coordEnv = [...coordProvider.sessions.values()][0]!.env!;
    const res = await fetch(coordEnv.SUPAPLANE_COORDINATION_URL!, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${coordEnv.SUPAPLANE_CAPABILITY_TOKEN!}`,
      },
      body: JSON.stringify({
        rpc: "worker.stop",
        args: { sessionId: worker.session.sessionId, removeWorktree: true, deleteBranch: true },
      }),
    });
    expect(res.status).toBe(403);
    const branches = execFileSync("git", ["-C", repoDir, "branch", "--list", "feature/*"], {
      encoding: "utf8",
    });
    expect(branches).toContain(worker.session.ownership!.branch);
    expect(existsSync(worker.workspace.cwd)).toBe(true);
  });

  it("rolls back a new worktree, branch, workspace, and token when session start fails", async () => {
    class FailingProvider extends MockCoordinationProvider {
      override createSession(): Promise<AgentSessionHandle> {
        return Promise.reject(new Error("deliberate start failure"));
      }
    }
    const coordProvider = new MockCoordinationProvider({ id: "mock-coord" });
    const failingProvider = new FailingProvider({ id: "mock-failing" });
    const started = await bootDaemon([coordProvider, failingProvider]);
    const client = await connectClient(started.port, "rollback-ui", "master-secret-token");
    clients.push(client);
    const ensured = await client.ensureCoordinator({
      rootCwd: repoDir,
      providerId: "mock-coord",
    });

    await expect(
      client.spawnWorker({
        projectId: ensured.project.projectId,
        coordinatorSessionId: ensured.session.sessionId,
        providerId: "mock-failing",
        branch: "worker/rolled-back",
      }),
    ).rejects.toThrow(/deliberate start failure/);

    expect(await readdir(join(supaplaneHome, "worktrees", ensured.project.projectId))).toEqual([]);
    expect(
      execFileSync("git", ["-C", repoDir, "branch", "--list", "worker/rolled-back"], {
        encoding: "utf8",
      }).trim(),
    ).toBe("");
    const { workspaces } = await client.rpc<never, { workspaces: { cwd: string }[] }>(
      "workspace.list",
    );
    expect(workspaces.some((workspace) => workspace.cwd.includes("rolled-back"))).toBe(false);
    expect(started.daemon.coordination.tokens.size).toBe(1);
  });

  it("enforces detached-snapshot reviewer isolation, Layer-3 dirty-tree abort, feedback routing, topic scoping, and restart recovery", async () => {
    const workerProvider = new MockCoordinationProvider({
      id: "mock-worker",
      supportsSteer: true,
      autoFinish: true,
    });
    const dirtyReviewerProvider = new MockCoordinationProvider({
      id: "mock-dirty-reviewer",
      supportsSteer: false,
      autoFinish: true,
      mutateOnPrompt: true,
    });
    const cleanReviewerProvider = new MockCoordinationProvider({
      id: "mock-clean-reviewer",
      supportsSteer: false,
      autoFinish: true,
    });

    const firstBoot = await bootDaemon([
      workerProvider,
      dirtyReviewerProvider,
      cleanReviewerProvider,
    ]);
    const client = await connectClient(firstBoot.port, "main-client", "master-secret-token");
    clients.push(client);

    // Topic-scoped subscriber listening only to an unrelated project
    const scopedClient = await connectClient(
      firstBoot.port,
      "scoped-client",
      "master-secret-token",
      ["project:prj_unrelated"],
    );
    clients.push(scopedClient);
    const scopedEvents: ServerEvent[] = [];
    scopedClient.onServerEvent((ev) => scopedEvents.push(ev));

    const ensured = await client.ensureCoordinator({
      rootCwd: repoDir,
      providerId: "mock-worker",
      maxConcurrentWorkers: 4,
      allowedProviders: ["mock-worker", "mock-dirty-reviewer", "mock-clean-reviewer"],
    });
    const worker = await client.spawnWorker({
      projectId: ensured.project.projectId,
      coordinatorSessionId: ensured.session.sessionId,
      providerId: "mock-worker",
      branch: "worker/fix-bug",
    });

    // Commit a file in worker's worktree
    await writeFile(join(worker.workspace.cwd, "feature.ts"), "export const v = 1;\n", "utf8");
    execFileSync("git", ["-C", worker.workspace.cwd, "add", "feature.ts"]);
    execFileSync("git", ["-C", worker.workspace.cwd, "commit", "-m", "add feature"]);
    const workerCommit = execFileSync("git", ["-C", worker.workspace.cwd, "rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim();

    await client.submitWorkerReport({
      sessionId: worker.session.sessionId,
      kind: "done",
      summary: "Implemented feature.ts",
      commits: [workerCommit],
      changedFiles: ["feature.ts"],
      findings: [],
      verification: [{ command: "bun test", ok: true }],
    });

    // 1. Spawn a misbehaving reviewer that mutates a file during a read-only turn -> Layer 3 aborts it!
    const dirtyReview = await client.spawnReviewer({
      targetSessionId: worker.session.sessionId,
      providerId: "mock-dirty-reviewer",
    });
    expect(dirtyReview.session.role).toBe("reviewer");
    expect(dirtyReview.session.ephemeral).toBe(true);
    expect(dirtyReview.session.policy?.executionMode).toBe("read_only");
    expect(dirtyReview.workspace.cwd).not.toBe(worker.workspace.cwd);
    expect(existsSync(join(dirtyReview.workspace.cwd, "feature.ts"))).toBe(true);

    const guardrailErrors: string[] = [];
    client.onAgentEvent((event) => {
      if (event.sessionId === dirtyReview.session.sessionId && event.type === "error") {
        guardrailErrors.push(`${event.code}:${event.message}`);
      }
    });

    await client.messageWorker({
      sessionId: dirtyReview.session.sessionId,
      prompt: "Review commit",
      mode: "send",
      attachments: [],
    });
    await new Promise((r) => setTimeout(r, 50));

    expect(guardrailErrors.some((msg) => msg.startsWith("forbidden:Read-only guardrail"))).toBe(
      true,
    );
    const dirtyRec = [...dirtyReviewerProvider.sessions.values()][0]!;
    expect(dirtyRec.aborted).toBeGreaterThanOrEqual(1);
    // Worker's own worktree was never mutated by the reviewer
    expect(existsSync(join(worker.workspace.cwd, "unexpected-edit.txt"))).toBe(false);

    // 2. Clean reviewer submits a blocker finding
    const cleanReview = await client.spawnReviewer({
      targetSessionId: worker.session.sessionId,
      providerId: "mock-clean-reviewer",
    });
    await client.submitWorkerReport({
      sessionId: cleanReview.session.sessionId,
      kind: "done",
      summary: "Found 1 blocker in feature.ts",
      commits: [],
      changedFiles: [],
      findings: [
        {
          severity: "blocker",
          title: "Handle null input",
          file: "feature.ts",
          line: 1,
          details: "Guard against null values before returning.",
        },
      ],
      verification: [],
    });

    // Scoped client subscribed only to prj_unrelated did not receive this project's events
    expect(scopedEvents).toHaveLength(0);

    // 3. Restart the daemon against the same supaplaneHome
    for (const c of clients) c.close();
    clients = [];
    await firstBoot.daemon.stop();
    daemon = undefined;

    // A tampered sidecar may retain scheduling controls, but cannot escalate execution policy.
    const coordinatorRecordPath = join(
      supaplaneHome,
      "projects",
      ensured.project.projectId,
      "sessions",
      `${ensured.session.sessionId}.json`,
    );
    const coordinatorRecord = JSON.parse(await readFile(coordinatorRecordPath, "utf8")) as {
      policy: Record<string, unknown>;
    };
    coordinatorRecord.policy.executionMode = "read_write";
    await writeFile(coordinatorRecordPath, JSON.stringify(coordinatorRecord));

    const resumedProvider = new MockCoordinationProvider({
      id: "mock-worker",
      supportsSteer: true,
      autoFinish: true,
    });
    const secondBoot = await bootDaemon([resumedProvider]);
    const clientAfterRestart = await connectClient(
      secondBoot.port,
      "restarted-client",
      "master-secret-token",
    );
    clients.push(clientAfterRestart);

    // Project, coordinator, worker, branch ownership, and latest report survived restart
    const { projects } = await clientAfterRestart.listProjects();
    expect(projects.map((p) => p.projectId)).toContain(ensured.project.projectId);
    const { sessions: restoredWorkers } = await clientAfterRestart.listWorkers({
      projectId: ensured.project.projectId,
    });
    const restoredWorker = restoredWorkers.find((s) => s.sessionId === worker.session.sessionId);
    expect(restoredWorker).toBeDefined();
    expect(restoredWorker?.ownership?.branch).toBe("worker/fix-bug");
    expect(restoredWorker?.latestReport?.summary).toBe("Implemented feature.ts");

    // 4. Route blocker finding to dormant worker -> lazily resumes with the exact same sessionId!
    const routed = await clientAfterRestart.routeFeedback({
      sessionId: worker.session.sessionId,
      sourceSessionId: cleanReview.session.sessionId,
      feedback: "Please address the reviewer blocker before merge.",
      findings: [
        {
          severity: "blocker",
          title: "Handle null input",
          file: "feature.ts",
          line: 1,
          details: "Guard against null values before returning.",
        },
      ],
      verification: [],
      mode: "auto",
    });

    expect(routed.resumed).toBe(true);
    expect(routed.session.sessionId).toBe(worker.session.sessionId);
    expect(routed.delivered).toBe("sent");

    const resumedRec = [...resumedProvider.sessions.values()][0]!;
    expect(resumedRec.resumed).toBe(true);
    expect(resumedRec.cwd).toBe(worker.workspace.cwd);
    expect(resumedRec.prompts[0]).toContain("Handle null input");
    expect(resumedRec.prompts[0]).toContain("feature.ts:1");

    // Report delivery resumes the dormant coordinator once with role-derived execution policy.
    await clientAfterRestart.submitWorkerReport({
      sessionId: worker.session.sessionId,
      kind: "checkpoint",
      summary: "Follow-up complete",
      commits: [],
      changedFiles: [],
      findings: [],
      verification: [],
    });
    const resumedCoordinator = [...resumedProvider.sessions.values()].find(
      (record) => record.resumed && record.cwd === ensured.workspace.cwd,
    );
    expect(resumedCoordinator?.policy).toMatchObject({
      executionMode: "coordination_only",
      maxConcurrentWorkers: 4,
      allowedProviders: ["mock-worker", "mock-dirty-reviewer", "mock-clean-reviewer"],
    });
  });
});

describe("coordinationBaseUrl", () => {
  it("maps wildcard hosts to loopback and brackets IPv6 exactly once", () => {
    expect(coordinationBaseUrl("0.0.0.0", 17687)).toBe("http://127.0.0.1:17687");
    expect(coordinationBaseUrl("*", 17687)).toBe("http://127.0.0.1:17687");
    expect(coordinationBaseUrl("::", 17687)).toBe("http://[::1]:17687");
    expect(coordinationBaseUrl("[::]", 17687)).toBe("http://[::1]:17687");
    expect(coordinationBaseUrl("::1", 17687)).toBe("http://[::1]:17687");
    expect(coordinationBaseUrl("[::1]", 17687)).toBe("http://[::1]:17687");
  });
});
