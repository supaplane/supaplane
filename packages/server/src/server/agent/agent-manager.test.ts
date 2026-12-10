import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Logger } from "pino";
import { describe, expect, it } from "vitest";

import { AgentManager } from "./agent-manager.js";
import type {
  AgentClient,
  AgentEventSink,
  AgentSession,
  AgentSessionHandle,
  CreateSessionArgs,
  PermissionDecision,
  ResumeSessionArgs,
} from "./agent-sdk-types.js";
import { HandleStore } from "./handle-store.js";
import { PermissionGate } from "./providers/acp/permission-decision.js";

const silentLogger = {
  child: () => silentLogger,
  warn: () => undefined,
  info: () => undefined,
} as unknown as Logger;

class HoldingSession implements AgentSession {
  readonly gate = new PermissionGate();

  send(): Promise<void> {
    return Promise.resolve();
  }

  abort(): Promise<void> {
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
}

class HoldingClient implements AgentClient {
  readonly providerId = "fake";
  last: HoldingSession | undefined;

  createSession(_args: CreateSessionArgs, _emit: AgentEventSink): Promise<AgentSessionHandle> {
    const session = new HoldingSession();
    this.last = session;
    return Promise.resolve({
      session,
      handle: { provider: this.providerId, sessionId: "upstream" },
    });
  }

  resumeSession(_args: ResumeSessionArgs, _emit: AgentEventSink): Promise<AgentSessionHandle> {
    return this.createSession({ cwd: _args.cwd }, _emit);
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
}

describe("AgentManager permission resolution", () => {
  it("delivers a decision to the session holding the request", async () => {
    const home = await mkdtemp(join(tmpdir(), "supaplane-permissions-"));
    const manager = new AgentManager({ handleStore: new HandleStore(home), logger: silentLogger });
    const client = new HoldingClient();
    manager.registerProvider(client);
    await manager.startSession({
      workspaceId: "ws",
      cwd: home,
      providerId: "fake",
    });
    const session = client.last;
    if (session === undefined) throw new Error("session was not created");

    const options = [{ optionId: "no", kind: "reject_once" }];
    const pending = session.gate.wait("perm_1", options, {
      reason: "edit file",
      payload: { options },
      ts: 42,
    });
    const listed = manager.listSessions();
    expect(listed).toHaveLength(1);
    expect(listed[0]?.pendingPermission).toEqual({
      requestId: "perm_1",
      reason: "edit file",
      payload: { options },
      ts: 42,
    });
    manager.resolvePermission("perm_1", "deny");
    await expect(pending).resolves.toEqual({ outcome: "selected", optionId: "no" });
    expect(manager.listSessions()[0]?.pendingPermission).toBeUndefined();
    expect(() => manager.resolvePermission("perm_1", "allow")).toThrow(
      /Unknown permission request/,
    );
  });
});
