import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SupaplaneClient } from "@echohello/client";
import {
  CONTEXT_LIMITS,
  ServerEnvelopeSchema,
  SUPAPLANE_PROTOCOL_VERSION,
  type ContextChangedEvent,
  type ContextListResult,
  type ContextMutationResult,
  type ContextReadResult,
  type RpcResponse,
  type ServerEvent,
} from "@echohello/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";

import { startDaemon, type DaemonHandle } from "../../daemon.js";
import type {
  AgentClient,
  AgentEventSink,
  AgentSession,
  AgentSessionHandle,
  CreateSessionArgs,
  ResumeSessionArgs,
} from "../agent/agent-sdk-types.js";

const AUTH_TOKEN = "project-context-e2e-token";
const PINNED_MARKER = "PINNED_ARCHITECTURE_DECISION";

interface RecordedAgent {
  readonly upstreamId: string;
  readonly cwd: string;
  readonly env: Record<string, string> | undefined;
  readonly prompts: string[];
  readonly emit: AgentEventSink;
  readonly resumed: boolean;
}

class FakeContextAgentClient implements AgentClient {
  readonly providerId = "fake-context";
  readonly sessions: RecordedAgent[] = [];
  #counter = 0;

  createSession(args: CreateSessionArgs, emit: AgentEventSink): Promise<AgentSessionHandle> {
    return Promise.resolve(this.#start(args.cwd, args.env, emit, false));
  }

  resumeSession(args: ResumeSessionArgs, emit: AgentEventSink): Promise<AgentSessionHandle> {
    const started = this.#start(args.cwd, args.env, emit, true, args.handle.sessionId);
    return Promise.resolve(started);
  }

  listModels(): Promise<never[]> {
    return Promise.resolve([]);
  }

  listModes(): Promise<never[]> {
    return Promise.resolve([]);
  }

  listImportableSessions(): Promise<never[]> {
    return Promise.resolve([]);
  }

  forSession(sessionId: string): RecordedAgent {
    const record = this.sessions.find(
      (candidate) => candidate.env?.SUPAPLANE_SESSION_ID === sessionId,
    );
    if (record === undefined) throw new Error(`No fake session recorded for ${sessionId}`);
    return record;
  }

  #start(
    cwd: string,
    env: Record<string, string> | undefined,
    emit: AgentEventSink,
    resumed: boolean,
    existingUpstreamId?: string,
  ): AgentSessionHandle {
    const upstreamId = existingUpstreamId ?? `fake_upstream_${++this.#counter}`;
    const recorded: RecordedAgent = { upstreamId, cwd, env, prompts: [], emit, resumed };
    this.sessions.push(recorded);
    const session: AgentSession = {
      send: async (prompt: string) => {
        recorded.prompts.push(prompt);
        emit({
          type: "message.final",
          partId: `context_part_${recorded.prompts.length}`,
          text: `acknowledged turn ${recorded.prompts.length}`,
          ts: Date.now(),
        });
        emit({ type: "status", status: "idle", ts: Date.now() });
      },
      abort: async () => {
        emit({ type: "status", status: "idle", ts: Date.now() });
      },
      dispose: async () => {},
    };
    return {
      session,
      handle: { provider: this.providerId, sessionId: upstreamId, metadata: { cwd } },
    };
  }
}

interface HttpRpcResult {
  status: number;
  body: { ok: boolean; result?: unknown; error?: { code: string; message: string } };
}

interface McpResult {
  status: number;
  body: {
    result?: {
      tools?: { name: string }[];
      isError?: boolean;
      content?: { type: string; text: string }[];
    };
    error?: unknown;
  };
}

function git(cwd: string, args: string[]): string {
  return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" }).trim();
}

function initGitRepo(dir: string): void {
  execFileSync("git", ["init", "-b", "main", dir]);
  git(dir, ["config", "user.email", "context-e2e@example.com"]);
  git(dir, ["config", "user.name", "Context E2E"]);
  git(dir, ["config", "commit.gpgsign", "false"]);
}

async function commitReadme(dir: string, title: string): Promise<void> {
  await writeFile(join(dir, "README.md"), `# ${title}\n`, "utf8");
  git(dir, ["add", "README.md"]);
  git(dir, ["commit", "-m", "initial commit"]);
}

async function waitFor<T>(
  values: readonly T[],
  predicate: (value: T) => boolean,
  timeoutMs = 5000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const match = values.find(predicate);
    if (match !== undefined) return match;
    if (Date.now() >= deadline) throw new Error("Timed out waiting for daemon state");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function synchronize(client: SupaplaneClient): Promise<void> {
  let unsubscribe: (() => void) | undefined;
  const pong = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out waiting for pong")), 2000);
    unsubscribe = client.onServerEvent((event) => {
      if (event.kind !== "pong") return;
      clearTimeout(timer);
      resolve();
    });
  });
  client.sendCommand({ type: "ping", ts: Date.now() });
  try {
    await pong;
  } finally {
    unsubscribe?.();
  }
}

async function subscribe(
  client: SupaplaneClient,
  topics: string[],
  events: ServerEvent[],
): Promise<void> {
  client.onServerEvent((event) => events.push(event));
  client.sendCommand({ type: "subscribe", topics });
  await synchronize(client);
}

async function rawWsRpc(endpoint: string, rpc: string, args: unknown): Promise<RpcResponse> {
  const requestId = `raw_${Date.now()}`;
  return new Promise<RpcResponse>((resolve, reject) => {
    const socket = new WebSocket(endpoint);
    const timer = setTimeout(() => finish(new Error("Raw RPC timed out")), 3000);
    let sent = false;

    function finish(error?: Error, response?: RpcResponse): void {
      clearTimeout(timer);
      socket.removeAllListeners();
      socket.close();
      if (error !== undefined) reject(error);
      else if (response !== undefined) resolve(response);
    }

    socket.on("open", () => {
      socket.send(
        JSON.stringify({
          type: "hello",
          clientId: "raw-context-client",
          clientType: "cli",
          protocolVersion: SUPAPLANE_PROTOCOL_VERSION,
          capabilities: {},
          authToken: AUTH_TOKEN,
        }),
      );
    });
    socket.on("message", (data) => {
      try {
        const envelope = ServerEnvelopeSchema.parse(JSON.parse(data.toString()));
        if ("type" in envelope && envelope.type === "hello_ack" && !sent) {
          sent = true;
          socket.send(JSON.stringify({ rpc, requestId, args }));
          return;
        }
        if (
          "kind" in envelope &&
          envelope.kind === "rpc_response" &&
          envelope.requestId === requestId
        ) {
          finish(undefined, envelope);
        }
      } catch (error) {
        finish(error instanceof Error ? error : new Error(String(error)));
      }
    });
    socket.on("error", (error) => finish(error));
  });
}

async function authorizedRpc(
  record: RecordedAgent,
  rpc: string,
  args: unknown,
): Promise<HttpRpcResult> {
  const response = await fetch(record.env!.SUPAPLANE_COORDINATION_URL!, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${record.env!.SUPAPLANE_CAPABILITY_TOKEN!}`,
    },
    body: JSON.stringify({ rpc, args }),
  });
  return { status: response.status, body: (await response.json()) as HttpRpcResult["body"] };
}

async function authorizedMcp(
  record: RecordedAgent,
  method: string,
  params?: unknown,
): Promise<McpResult> {
  const response = await fetch(record.env!.SUPAPLANE_MCP_URL!, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${record.env!.SUPAPLANE_CAPABILITY_TOKEN!}`,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      ...(params === undefined ? {} : { params }),
    }),
  });
  return { status: response.status, body: (await response.json()) as McpResult["body"] };
}

function contextEvents(events: readonly ServerEvent[]): ContextChangedEvent[] {
  return events.filter((event): event is ContextChangedEvent => event.kind === "context_changed");
}

describe("daemon e2e: project context", () => {
  let rootDir: string;
  let supaplaneHome: string;
  let repoDir: string;
  let daemon: DaemonHandle | undefined;
  let clients: SupaplaneClient[];

  beforeEach(async () => {
    rootDir = await mkdtemp(join(tmpdir(), "supaplane-context-e2e-"));
    supaplaneHome = join(rootDir, "home");
    repoDir = join(rootDir, "repo-a");
    initGitRepo(repoDir);
    await commitReadme(repoDir, "Project A");
    clients = [];
  });

  afterEach(async () => {
    for (const client of clients) client.close();
    clients = [];
    if (daemon !== undefined) {
      await daemon.stop();
      daemon = undefined;
    }
    await rm(rootDir, { recursive: true, force: true });
  });

  async function boot(provider = new FakeContextAgentClient()): Promise<{
    provider: FakeContextAgentClient;
    port: number;
  }> {
    const started = await startDaemon({
      config: {
        listenHost: "127.0.0.1",
        listenPort: 0,
        logLevel: "error",
        daemonAuthToken: AUTH_TOKEN,
      },
      supaplaneHome,
    });
    started.agentManager.registerProvider(provider);
    daemon = started;
    return { provider, port: (started.httpServer.address() as AddressInfo).port };
  }

  async function connect(port: number, clientId: string): Promise<SupaplaneClient> {
    const client = new SupaplaneClient({
      endpoint: `ws://127.0.0.1:${port}`,
      clientId,
      clientType: "cli",
      authToken: AUTH_TOKEN,
      reconnect: false,
    });
    clients.push(client);
    await client.connect();
    return client;
  }

  async function createEntry(
    client: SupaplaneClient,
    projectId: string,
    overrides: { title?: string; body?: string; pinned?: boolean } = {},
  ): Promise<ContextMutationResult> {
    return client.rpc("context.create", {
      projectId,
      kind: "decision",
      title: overrides.title ?? "Use durable project context",
      summary: "Shared across agent roles",
      body: overrides.body ?? "The daemon owns durable project knowledge.",
      tags: ["architecture"],
      ...(overrides.pinned === undefined ? {} : { pinned: overrides.pinned }),
    });
  }

  it("round-trips CRUD, OCC details, and metadata-only events on both context topics", async () => {
    const { port } = await boot();
    const client = await connect(port, "context-writer");
    const contextSubscriber = await connect(port, "context-subscriber");
    const projectSubscriber = await connect(port, "project-subscriber");
    const unrelatedSubscriber = await connect(port, "unrelated-subscriber");
    const contextTopicEvents: ServerEvent[] = [];
    const projectTopicEvents: ServerEvent[] = [];
    const unrelatedEvents: ServerEvent[] = [];
    const projectId = "prj_context_crud";

    await subscribe(contextSubscriber, [`context:${projectId}`], contextTopicEvents);
    await subscribe(projectSubscriber, [`project:${projectId}`], projectTopicEvents);
    await subscribe(unrelatedSubscriber, ["context:prj_unrelated"], unrelatedEvents);

    const created = await createEntry(client, projectId);
    const entryId = created.entry!.entryId;
    const read = await client.rpc<unknown, ContextReadResult>("context.read", {
      projectId,
      entryId,
    });
    expect(read).toMatchObject({
      notModified: false,
      entry: { body: "The daemon owns durable project knowledge." },
    });
    const cached = await client.rpc<unknown, ContextReadResult>("context.read", {
      projectId,
      entryId,
      ifNoneMatch: created.entry!.etag,
    });
    expect(cached).toMatchObject({ notModified: true, entry: null });
    expect(cached.entry).toBeNull();

    const updated = await client.rpc<unknown, ContextMutationResult>("context.update", {
      projectId,
      entryId,
      expectedVersion: 1,
      expectedEtag: created.entry!.etag,
      patch: { summary: "Updated summary", pinned: true },
    });
    expect(updated.entry).toMatchObject({ version: 2, summary: "Updated summary", pinned: true });

    const staleResponse = await rawWsRpc(`ws://127.0.0.1:${port}`, "context.update", {
      projectId,
      entryId,
      expectedVersion: 1,
      patch: { title: "Stale write" },
    });
    expect(staleResponse.ok).toBe(false);
    expect(staleResponse.error).toMatchObject({
      code: "conflict",
      details: {
        currentVersion: 2,
        currentEtag: updated.entry!.etag,
        currentMeta: updated.entry,
      },
    });

    const listed = await client.rpc<unknown, ContextListResult>("context.list", { projectId });
    expect(listed.entries).toHaveLength(1);
    expect(listed.entries[0]).toEqual(updated.entry);
    expect(listed.entries[0]).not.toHaveProperty("body");

    const deleted = await client.rpc<unknown, ContextMutationResult>("context.delete", {
      projectId,
      entryId,
      expectedVersion: 2,
      expectedEtag: updated.entry!.etag,
    });
    expect(deleted).toMatchObject({ entry: null, change: { op: "delete", meta: null } });
    const afterDelete = await client.rpc<unknown, ContextListResult>("context.list", { projectId });
    expect(afterDelete.entries).toEqual([]);
    expect(afterDelete.deletedIds).toContain(entryId);

    await waitFor(
      contextTopicEvents,
      (event) =>
        contextEvents([event]).length === 1 &&
        event.kind === "context_changed" &&
        event.change.op === "delete",
    );
    await waitFor(
      projectTopicEvents,
      (event) => event.kind === "context_changed" && event.change.op === "delete",
    );
    for (const events of [contextEvents(contextTopicEvents), contextEvents(projectTopicEvents)]) {
      expect(events.map((event) => event.change.op)).toEqual(["create", "update", "delete"]);
      for (const event of events) {
        expect(event.change.projectId).toBe(projectId);
        expect(event.change).not.toHaveProperty("body");
        expect(event.change.meta !== null && "body" in event.change.meta).toBe(false);
      }
    }
    expect(contextEvents(unrelatedEvents)).toEqual([]);
  }, 20_000);

  it("enforces capability-token project, session, and role ACLs over HTTP and MCP", async () => {
    const { provider, port } = await boot();
    const client = await connect(port, "acl-client");
    const otherRepo = join(rootDir, "repo-b");
    initGitRepo(otherRepo);
    await commitReadme(otherRepo, "Project B");

    const coordinatorA = await client.ensureCoordinator({
      rootCwd: repoDir,
      providerId: provider.providerId,
    });
    const coordinatorB = await client.ensureCoordinator({
      rootCwd: otherRepo,
      providerId: provider.providerId,
    });
    const workerA = await client.spawnWorker({
      projectId: coordinatorA.project.projectId,
      coordinatorSessionId: coordinatorA.session.sessionId,
      providerId: provider.providerId,
      branch: "worker/context-acl",
    });
    const reviewerA = await client.spawnReviewer({
      targetSessionId: workerA.session.sessionId,
      providerId: provider.providerId,
    });
    const coordinatorRecord = provider.forSession(coordinatorA.session.sessionId);
    const workerRecord = provider.forSession(workerA.session.sessionId);
    const reviewerRecord = provider.forSession(reviewerA.session.sessionId);

    const created = await authorizedRpc(coordinatorRecord, "context.create", {
      projectId: coordinatorA.project.projectId,
      sessionId: coordinatorA.session.sessionId,
      kind: "convention",
      title: "Capability scoped convention",
      body: "Only this project's agents may read it.",
      tags: [],
    });
    expect(created.status).toBe(200);
    const entry = (created.body.result as ContextMutationResult).entry!;
    expect(entry.createdBySessionId).toBe(coordinatorA.session.sessionId);
    const workerWrite = await authorizedRpc(workerRecord, "context.update", {
      projectId: coordinatorA.project.projectId,
      entryId: entry.entryId,
      expectedVersion: entry.version,
      sessionId: workerA.session.sessionId,
      patch: { summary: "Worker update" },
    });
    expect(workerWrite.status).toBe(200);

    for (const record of [coordinatorRecord, workerRecord, reviewerRecord]) {
      const read = await authorizedRpc(record, "context.read", {
        projectId: coordinatorA.project.projectId,
        entryId: entry.entryId,
      });
      expect(read.status).toBe(200);
      const crossProject = await authorizedRpc(record, "context.list", {
        projectId: coordinatorB.project.projectId,
      });
      expect(crossProject.status).toBe(403);
      const mismatchedSession = await authorizedRpc(record, "context.read", {
        projectId: coordinatorA.project.projectId,
        entryId: entry.entryId,
        sessionId: "ses_someone_else",
      });
      expect(mismatchedSession.status).toBe(403);
    }

    const reviewerWrite = await authorizedRpc(reviewerRecord, "context.create", {
      projectId: coordinatorA.project.projectId,
      sessionId: reviewerA.session.sessionId,
      kind: "research",
      title: "Forbidden reviewer write",
      body: "This must not persist.",
      tags: [],
    });
    expect(reviewerWrite.status).toBe(403);

    const readTools = ["context_list", "context_search", "context_read"];
    const writeTools = ["context_create", "context_update", "context_delete"];
    for (const record of [coordinatorRecord, workerRecord, reviewerRecord]) {
      const listed = await authorizedMcp(record, "tools/list");
      expect(listed.status).toBe(200);
      const names = listed.body.result?.tools?.map((tool) => tool.name) ?? [];
      for (const tool of readTools) expect(names).toContain(tool);
      const forbidden = record === reviewerRecord ? writeTools : [];
      const expected = record === reviewerRecord ? [] : writeTools;
      for (const tool of forbidden) expect(names).not.toContain(tool);
      for (const tool of expected) expect(names).toContain(tool);
    }

    const mcpRead = await authorizedMcp(reviewerRecord, "tools/call", {
      name: "context_read",
      arguments: { projectId: coordinatorA.project.projectId, entryId: entry.entryId },
    });
    expect(mcpRead.body.result?.isError).not.toBe(true);
    expect(mcpRead.body.result?.content?.[0]?.text).toContain(
      "Only this project's agents may read it.",
    );
    const mcpReviewWrite = await authorizedMcp(reviewerRecord, "tools/call", {
      name: "context_create",
      arguments: {
        projectId: coordinatorA.project.projectId,
        sessionId: reviewerA.session.sessionId,
        kind: "research",
        title: "Forbidden MCP write",
        body: "No write access.",
        tags: [],
      },
    });
    expect(mcpReviewWrite.body.result?.isError).toBe(true);
  }, 20_000);

  it("injects one bounded context preamble into each role's first prompt only", async () => {
    const { provider, port } = await boot();
    const client = await connect(port, "boot-client");
    const { project } = daemon!.projects.openProject(repoDir);
    const projectId = project.projectId;
    await createEntry(client, projectId, {
      title: "Large pinned research",
      body: `LARGE_BODY_MARKER\n${"x".repeat(20 * 1024)}`,
      pinned: true,
    });
    await createEntry(client, projectId, {
      title: "Pinned architecture decision",
      body: PINNED_MARKER,
      pinned: true,
    });

    const coordinator = await client.ensureCoordinator({
      projectId,
      rootCwd: repoDir,
      providerId: provider.providerId,
      initialPrompt: "coordinator first task",
    });
    const worker = await client.spawnWorker({
      projectId: coordinator.project.projectId,
      coordinatorSessionId: coordinator.session.sessionId,
      providerId: provider.providerId,
      branch: "worker/context-boot",
      prompt: "worker first task",
    });
    const reviewer = await client.spawnReviewer({
      targetSessionId: worker.session.sessionId,
      providerId: provider.providerId,
      prompt: "reviewer first task",
    });
    const roles = [
      {
        state: coordinator.session,
        first: "coordinator first task",
        second: "coordinator second task",
      },
      { state: worker.session, first: "worker first task", second: "worker second task" },
      { state: reviewer.session, first: "reviewer first task", second: "reviewer second task" },
    ];

    for (const role of roles) {
      const record = provider.forSession(role.state.sessionId);
      await waitFor(record.prompts, (prompt) => prompt.endsWith(role.first));
      const first = record.prompts[0]!;
      const suffix = `\n\n${role.first}`;
      expect(first.endsWith(suffix)).toBe(true);
      const preamble = first.slice(0, -suffix.length);
      expect(preamble).toContain("## Shared project context");
      expect(preamble).toContain(PINNED_MARKER);
      expect(first.split(PINNED_MARKER)).toHaveLength(2);
      expect(new TextEncoder().encode(preamble).length).toBeLessThanOrEqual(
        CONTEXT_LIMITS.bootPreambleMaxBytes,
      );
      expect(preamble).not.toContain("LARGE_BODY_MARKER\n" + "x".repeat(1024));

      await client.messageWorker({
        sessionId: role.state.sessionId,
        prompt: role.second,
        mode: "send",
        attachments: [],
      });
      await waitFor(record.prompts, (prompt) => prompt === role.second);
      expect(record.prompts).toHaveLength(2);
      expect(record.prompts[1]).toBe(role.second);
      expect(record.prompts[1]).not.toContain("## Shared project context");
    }

    await synchronize(client);
    const leaked = await client.rpc<unknown, { hits: unknown[] }>("transcript.search", {
      query: PINNED_MARKER,
    });
    expect(leaked.hits).toEqual([]);
    const firstTurn = await client.rpc<unknown, { hits: { role: string; text: string }[] }>(
      "transcript.search",
      { query: "coordinator first task" },
    );
    expect(firstTurn.hits).toContainEqual(
      expect.objectContaining({ role: "user", text: "coordinator first task" }),
    );
    expect(firstTurn.hits.every((hit) => !hit.text.includes("## Shared project context"))).toBe(
      true,
    );
  }, 20_000);

  it("persists context across restart without changing the repo or managed worktree", async () => {
    const first = await boot();
    const client = await connect(first.port, "persistence-client");
    const coordinator = await client.ensureCoordinator({
      rootCwd: repoDir,
      providerId: first.provider.providerId,
    });
    const worker = await client.spawnWorker({
      projectId: coordinator.project.projectId,
      coordinatorSessionId: coordinator.session.sessionId,
      providerId: first.provider.providerId,
      branch: "worker/context-persistence",
    });
    const created = await createEntry(client, coordinator.project.projectId, {
      title: "Survives daemon restart",
      body: "Persistent body\nWith multiple lines.",
      pinned: true,
    });
    const entryId = created.entry!.entryId;

    for (const cwd of [repoDir, worker.workspace.cwd]) {
      expect(git(cwd, ["status", "--porcelain=v1"])).toBe("");
      expect(git(cwd, ["diff", "HEAD"])).toBe("");
    }

    for (const openClient of clients) openClient.close();
    clients = [];
    await daemon!.stop();
    daemon = undefined;

    const second = await boot();
    const restarted = await connect(second.port, "persistence-restarted-client");
    const read = await restarted.rpc<unknown, ContextReadResult>("context.read", {
      projectId: coordinator.project.projectId,
      entryId,
    });
    expect(read.entry).toMatchObject({
      entryId,
      title: "Survives daemon restart",
      body: "Persistent body\nWith multiple lines.",
      version: 1,
      etag: created.entry!.etag,
      pinned: true,
    });
    const cached = await restarted.rpc<unknown, ContextReadResult>("context.read", {
      projectId: coordinator.project.projectId,
      entryId,
      ifNoneMatch: created.entry!.etag,
    });
    expect(cached.notModified).toBe(true);
    expect(cached.entry).toBeNull();

    for (const cwd of [repoDir, worker.workspace.cwd]) {
      expect(git(cwd, ["status", "--porcelain=v1"])).toBe("");
      expect(git(cwd, ["diff", "HEAD"])).toBe("");
    }
  }, 20_000);
});
