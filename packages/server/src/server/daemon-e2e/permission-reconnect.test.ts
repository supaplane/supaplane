import { mkdtemp } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SupaplaneClient } from "@echohello/client";
import { SupaplaneError, type ServerEvent, type SessionState } from "@echohello/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { startDaemon, type DaemonHandle } from "../../daemon.js";
import type {
  AgentClient,
  AgentEventSink,
  AgentSession,
  AgentSessionHandle,
  CreateSessionArgs,
  ImportableSession,
  PermissionDecision,
  ResumeSessionArgs,
} from "../agent/agent-sdk-types.js";
import { PermissionGate } from "../agent/providers/acp/permission-decision.js";

const OPTIONS = [
  { optionId: "once", kind: "allow_once", name: "Allow once" },
  { optionId: "always", kind: "allow_always", name: "Always allow" },
  { optionId: "no", kind: "reject_once", name: "Reject" },
] as const;

class InteractiveSession implements AgentSession {
  readonly gate = new PermissionGate();
  readonly #emit: AgentEventSink;
  #held: Promise<unknown> | null = null;

  constructor(emit: AgentEventSink) {
    this.#emit = emit;
  }

  send(prompt: string): Promise<void> {
    const ts = Date.now();
    this.#emit({ type: "status", status: "running", ts });
    const requestId = `perm_${prompt}`;
    const payload = { options: OPTIONS, toolCall: { title: prompt } };
    this.#held = this.gate
      .wait(requestId, OPTIONS, { reason: prompt, payload, ts })
      .then((result) => {
        this.#held = null;
        this.#emit({ type: "status", status: "running", ts: Date.now() });
        return result;
      });
    this.#emit({
      type: "permission_request",
      requestId,
      reason: prompt,
      payload,
      ts,
    });
    this.#emit({ type: "status", status: "waiting", ts });
    return Promise.resolve();
  }

  abort(): Promise<void> {
    this.gate.cancelAll();
    this.#emit({ type: "status", status: "idle", ts: Date.now() });
    return Promise.resolve();
  }

  dispose(): Promise<void> {
    this.gate.cancelAll();
    return Promise.resolve();
  }

  resolvePermission(requestId: string, decision: PermissionDecision): "resolved" | "absent" {
    if (!this.gate.has(requestId)) return "absent";
    this.gate.decide(requestId, decision);
    return "resolved";
  }

  listPendingPermissions() {
    return this.gate.list().map(({ requestId, reason, payload, ts }) => ({
      requestId,
      reason,
      payload,
      ts,
    }));
  }

  settled(): Promise<unknown> | null {
    return this.#held;
  }
}

class InteractiveProvider implements AgentClient {
  readonly providerId = "interactive-fake";
  last: InteractiveSession | undefined;

  createSession(_args: CreateSessionArgs, emit: AgentEventSink): Promise<AgentSessionHandle> {
    const session = new InteractiveSession(emit);
    this.last = session;
    return Promise.resolve({
      session,
      handle: { provider: this.providerId, sessionId: "upstream-perm" },
    });
  }

  resumeSession(args: ResumeSessionArgs, emit: AgentEventSink): Promise<AgentSessionHandle> {
    return this.createSession({ cwd: args.cwd }, emit);
  }

  listModels(): Promise<never[]> {
    return Promise.resolve([]);
  }

  listModes(): Promise<never[]> {
    return Promise.resolve([]);
  }

  listImportableSessions(): Promise<ImportableSession[]> {
    return Promise.resolve([]);
  }
}

async function waitFor<T>(
  collected: T[],
  predicate: (item: T) => boolean,
  timeoutMs = 5000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = collected.find(predicate);
    if (found !== undefined) return found;
    if (Date.now() > deadline) throw new Error("waitFor timed out");
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 25));
  }
}

async function connectClient(
  port: number,
  clientId: string,
): Promise<{ client: SupaplaneClient; events: ServerEvent[] }> {
  const client = new SupaplaneClient({
    endpoint: `ws://127.0.0.1:${port}`,
    clientId,
    clientType: "cli",
    reconnect: false,
  });
  const events: ServerEvent[] = [];
  client.onServerEvent((event) => events.push(event));
  await client.connect();
  return { client, events };
}

describe("daemon e2e: interactive permission reconnect", () => {
  let daemon: DaemonHandle;
  let provider: InteractiveProvider;
  let port: number;

  beforeEach(async () => {
    const supaplaneHome = await mkdtemp(join(tmpdir(), "supaplane-e2e-perm-"));
    daemon = await startDaemon({
      config: { listenPort: 0, logLevel: "error" },
      supaplaneHome,
    });
    provider = new InteractiveProvider();
    daemon.agentManager.registerProvider(provider);
    port = (daemon.httpServer.address() as AddressInfo).port;
  });

  afterEach(async () => {
    await daemon.stop();
  });

  it("restores a still-pending request for a second client and rejects a duplicate decision", async () => {
    const first = await connectClient(port, "perm-client-a");
    first.client.sendCommand({ type: "workspace.open", cwd: "/tmp/supaplane-e2e-perm" });
    const wsEvent = await waitFor(first.events, (e) => e.kind === "workspace_state");
    if (wsEvent.kind !== "workspace_state") throw new Error("unreachable");

    first.client.sendCommand({
      type: "session.start",
      workspaceId: wsEvent.workspace.workspaceId,
      providerId: "interactive-fake",
      initialPrompt: "edit file",
    });

    const waiting = await waitFor(
      first.events,
      (e) =>
        e.kind === "session_state" &&
        e.session.providerId === "interactive-fake" &&
        e.session.status === "waiting",
    );
    if (waiting.kind !== "session_state") throw new Error("unreachable");
    const session: SessionState = waiting.session;
    expect(session.pendingPermission?.requestId).toBe("perm_edit file");
    expect(session.pendingPermission?.reason).toBe("edit file");

    const second = await connectClient(port, "perm-client-b");
    const listed = await second.client.rpc<{ workspaceId?: string }, { sessions: SessionState[] }>(
      "session.list",
    );
    expect(listed.sessions).toHaveLength(1);
    expect(listed.sessions[0]?.status).toBe("waiting");
    expect(listed.sessions[0]?.pendingPermission).toEqual(session.pendingPermission);

    first.client.sendCommand({
      type: "permission.resolve",
      requestId: "perm_edit file",
      decision: "allow",
    });
    await expect(provider.last?.settled()).resolves.toEqual({
      outcome: "selected",
      optionId: "once",
    });

    await waitFor(
      second.events,
      (e) =>
        e.kind === "session_state" &&
        e.session.sessionId === session.sessionId &&
        e.session.status === "running" &&
        e.session.pendingPermission === undefined,
    );

    const after = await second.client.rpc<never, { sessions: SessionState[] }>("session.list");
    expect(after.sessions[0]?.status).toBe("running");
    expect(after.sessions[0]?.pendingPermission).toBeUndefined();

    // A stale duplicate must not apply the decision twice once the gate has cleared.
    expect(() => daemon.agentManager.resolvePermission("perm_edit file", "deny")).toThrow(
      /Unknown permission request/,
    );

    first.client.close();
    second.client.close();
  });

  it("lets a late client deny the restored request", async () => {
    const first = await connectClient(port, "perm-client-c");
    first.client.sendCommand({ type: "workspace.open", cwd: "/tmp/supaplane-e2e-perm-deny" });
    const wsEvent = await waitFor(first.events, (e) => e.kind === "workspace_state");
    if (wsEvent.kind !== "workspace_state") throw new Error("unreachable");

    first.client.sendCommand({
      type: "session.start",
      workspaceId: wsEvent.workspace.workspaceId,
      providerId: "interactive-fake",
      initialPrompt: "delete file",
    });
    await waitFor(
      first.events,
      (e) => e.kind === "session_state" && e.session.status === "waiting",
    );

    const second = await connectClient(port, "perm-client-d");
    const listed = await second.client.rpc<never, { sessions: SessionState[] }>("session.list");
    const requestId = listed.sessions[0]?.pendingPermission?.requestId;
    expect(requestId).toBe("perm_delete file");
    if (requestId === undefined) throw new Error("missing pending permission");

    second.client.sendCommand({
      type: "permission.resolve",
      requestId,
      decision: "deny",
    });
    await expect(provider.last?.settled()).resolves.toEqual({
      outcome: "selected",
      optionId: "no",
    });

    await waitFor(
      first.events,
      (e) =>
        e.kind === "session_state" &&
        e.session.status === "running" &&
        e.session.pendingPermission === undefined,
    );

    first.client.close();
    second.client.close();
  });

  it("answers a duplicate decision from a second client with an error and keeps the socket", async () => {
    const first = await connectClient(port, "perm-client-e");
    first.client.sendCommand({ type: "workspace.open", cwd: "/tmp/supaplane-e2e-perm-duplicate" });
    const wsEvent = await waitFor(first.events, (e) => e.kind === "workspace_state");
    if (wsEvent.kind !== "workspace_state") throw new Error("unreachable");

    first.client.sendCommand({
      type: "session.start",
      workspaceId: wsEvent.workspace.workspaceId,
      providerId: "interactive-fake",
      initialPrompt: "write file",
    });

    const waiting = await waitFor(
      first.events,
      (e) => e.kind === "session_state" && e.session.status === "waiting",
    );
    if (waiting.kind !== "session_state") throw new Error("unreachable");
    const session: SessionState = waiting.session;

    const second = await connectClient(port, "perm-client-f");
    const rejections: Error[] = [];
    second.client.on("error", (err) => rejections.push(err));

    first.client.sendCommand({
      type: "permission.resolve",
      requestId: "perm_write file",
      decision: "allow",
    });
    await expect(provider.last?.settled()).resolves.toEqual({
      outcome: "selected",
      optionId: "once",
    });
    await waitFor(
      second.events,
      (e) =>
        e.kind === "session_state" &&
        e.session.sessionId === session.sessionId &&
        e.session.status === "running" &&
        e.session.pendingPermission === undefined,
    );

    second.client.sendCommand({
      type: "permission.resolve",
      requestId: "perm_write file",
      decision: "deny",
    });

    const rejection = await waitFor(rejections, () => true);
    expect(rejection).toBeInstanceOf(SupaplaneError);
    expect(rejection.message).toContain("Unknown permission request: perm_write file");

    // The rejected command leaves the socket usable and the session untouched.
    const after = await second.client.rpc<never, { sessions: SessionState[] }>("session.list");
    expect(after.sessions[0]?.status).toBe("running");
    expect(after.sessions[0]?.pendingPermission).toBeUndefined();
    expect(provider.last?.settled()).toBeNull();

    first.client.close();
    second.client.close();
  });
});
