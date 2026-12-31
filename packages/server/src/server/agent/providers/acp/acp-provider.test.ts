import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import type { ChildProcess } from "node:child_process";

import type { ActiveSession, ClientConnection } from "@agentclientprotocol/sdk";
import type { SessionPolicy } from "@echohello/protocol";
import { describe, expect, it } from "vitest";

import type {
  AgentEventSink,
  CoordinationToolBridge,
  SessionScopedEvent,
} from "../../agent-sdk-types.js";
import { AcpAgentClient, AcpAgentSession, coordinationAwarePolicyGate } from "./acp-provider.js";
import { SessionPolicyGate } from "../../session-policy-gate.js";
import { PermissionGate, respondToAcpPermission } from "./permission-decision.js";

const OPTIONS = [{ optionId: "once", kind: "allow_once" }] as const;

function stubConnection(notified: string[]): ClientConnection {
  return {
    signal: new AbortController().signal,
    closed: Promise.resolve(),
    close: () => undefined,
    agent: {
      notify: (method: string) => {
        notified.push(method);
        return Promise.resolve();
      },
    },
  } as unknown as ClientConnection;
}

function stubActiveSession(): ActiveSession {
  return {
    sessionId: "upstream-1",
    dispose: () => undefined,
  } as unknown as ActiveSession;
}

function stubChild(): ChildProcess {
  return { kill: () => true } as unknown as ChildProcess;
}

describe("ACP coordination session configuration", () => {
  it("spawns the child with sanitized env and creates the session with token-authenticated MCP", async () => {
    const savedAuthToken = process.env.SUPAPLANE_AUTH_TOKEN;
    const savedDaemonToken = process.env.SUPAPLANE_DAEMON_AUTH_TOKEN;
    process.env.SUPAPLANE_AUTH_TOKEN = "master-secret";
    process.env.SUPAPLANE_DAEMON_AUTH_TOKEN = "daemon-master-secret";
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const child = Object.assign(new EventEmitter(), {
      stdin,
      stdout,
      kill: () => true,
    }) as unknown as ChildProcess;
    const spawned: { command?: string; args?: string[]; env?: NodeJS.ProcessEnv } = {};
    let newSessionRequest: unknown;
    const active = {
      sessionId: "acp-coordinator",
      nextUpdate: () => new Promise<never>(() => undefined),
      dispose: () => undefined,
    } as unknown as ActiveSession;
    const connection = {
      close: () => undefined,
      agent: {
        buildSession: (request: unknown) => {
          newSessionRequest = request;
          return { start: async () => active };
        },
      },
    } as unknown as ClientConnection;

    try {
      const client = new AcpAgentClient({
        id: "cursor",
        command: ["cursor-agent", "acp"],
        spawn: ((command: string, args: string[], options: { env?: NodeJS.ProcessEnv }) => {
          spawned.command = command;
          spawned.args = args;
          if (options.env !== undefined) spawned.env = options.env;
          return child;
        }) as never,
        connect: () => connection,
      });
      const bridge: CoordinationToolBridge = {
        role: "coordinator",
        allowedRpcs: ["project.list", "worker.spawn"],
        invoke: async () => ({ ok: true }),
      };
      const policy: SessionPolicy = {
        executionMode: "coordination_only",
        allowFileEdits: false,
        allowShell: false,
        allowDelegation: true,
      };
      const env = {
        SUPAPLANE_SESSION_ID: "ses_coord",
        SUPAPLANE_SESSION_ROLE: "coordinator",
        SUPAPLANE_CAPABILITY_TOKEN: "cap_coord",
        SUPAPLANE_MCP_URL: "http://127.0.0.1:17687/api/coordination/mcp",
        SUPAPLANE_AUTH_TOKEN: "must-not-leak",
      };

      const created = await client.createSession(
        { cwd: "/tmp/workspace", env, policy, coordinationTools: bridge },
        () => undefined,
      );

      expect(spawned.command).toBe("cursor-agent");
      expect(spawned.args).toEqual(["acp"]);
      expect(spawned.env).toMatchObject({
        SUPAPLANE_SESSION_ID: "ses_coord",
        SUPAPLANE_SESSION_ROLE: "coordinator",
        SUPAPLANE_CAPABILITY_TOKEN: "cap_coord",
        SUPAPLANE_MCP_URL: env.SUPAPLANE_MCP_URL,
      });
      expect(spawned.env?.SUPAPLANE_AUTH_TOKEN).toBeUndefined();
      expect(spawned.env?.SUPAPLANE_DAEMON_AUTH_TOKEN).toBeUndefined();
      expect(newSessionRequest).toEqual({
        cwd: "/tmp/workspace",
        mcpServers: [
          {
            type: "http",
            name: "supaplane_coordination",
            url: env.SUPAPLANE_MCP_URL,
            headers: [{ name: "authorization", value: "Bearer cap_coord" }],
          },
        ],
      });

      await created.session.dispose();
    } finally {
      stdin.end();
      stdout.end();
      if (savedAuthToken === undefined) delete process.env.SUPAPLANE_AUTH_TOKEN;
      else process.env.SUPAPLANE_AUTH_TOKEN = savedAuthToken;
      if (savedDaemonToken === undefined) delete process.env.SUPAPLANE_DAEMON_AUTH_TOKEN;
      else process.env.SUPAPLANE_DAEMON_AUTH_TOKEN = savedDaemonToken;
    }
  });
});

describe("ACP coordination policy", () => {
  it("accepts exact MCP tool identifiers but rejects titles that merely mention one", () => {
    const gate = coordinationAwarePolicyGate(
      new SessionPolicyGate({
        executionMode: "coordination_only",
        allowFileEdits: false,
        allowShell: false,
        allowDelegation: true,
      }),
      true,
    );

    expect(gate.evaluateToolCall({ title: "worker_spawn", toolKind: "other" }).allowed).toBe(false);
    expect(
      gate.evaluateToolCall({
        toolName: "supaplane_coordination:worker_spawn",
        title: "Spawn an implementation worker",
        toolKind: "other",
      }).allowed,
    ).toBe(true);
    expect(
      gate.evaluateToolCall({
        title: "mcp__supaplane_coordination__worker_list",
        toolKind: "other",
      }).allowed,
    ).toBe(false);
    expect(gate.evaluateToolCall({ title: "worker_spawn", toolKind: "edit" }).allowed).toBe(false);
    expect(
      gate.evaluateToolCall({ title: "Edit worker_spawn config", toolKind: "edit" }).allowed,
    ).toBe(false);
    expect(
      gate.evaluateToolCall({ toolName: "edit", title: "worker_spawn", toolKind: "edit" }).allowed,
    ).toBe(false);
  });
});

describe("ACP session abort", () => {
  it("releases a held permission so a stale decision cannot reach the agent", async () => {
    const gate = new PermissionGate();
    const events: SessionScopedEvent[] = [];
    const emit: AgentEventSink = (event) => {
      events.push(event);
    };
    const notified: string[] = [];
    const session = new AcpAgentSession({
      connection: stubConnection(notified),
      active: stubActiveSession(),
      child: stubChild(),
      emit,
      gate,
    });

    const pending = respondToAcpPermission({
      options: OPTIONS,
      approval: "interactive",
      requestId: "perm_1",
      gate,
      emit,
      reason: "edit file",
      payload: { tool: "edit" },
      now: 10,
    });
    expect(session.listPendingPermissions()).toHaveLength(1);

    await session.abort();

    expect(notified).toEqual(["session/cancel"]);
    expect(session.listPendingPermissions()).toEqual([]);
    expect(session.resolvePermission("perm_1", "allow")).toBe("absent");
    await expect(pending).resolves.toEqual({ outcome: "cancelled" });
    expect(events.filter((event) => event.type === "status").map((event) => event.status)).toEqual([
      "waiting",
      "idle",
    ]);
  });

  it("leaves an automatic request untouched", async () => {
    const gate = new PermissionGate();
    const events: SessionScopedEvent[] = [];
    const emit: AgentEventSink = (event) => {
      events.push(event);
    };
    const notified: string[] = [];
    const session = new AcpAgentSession({
      connection: stubConnection(notified),
      active: stubActiveSession(),
      child: stubChild(),
      emit,
      gate,
    });

    await expect(
      respondToAcpPermission({
        options: OPTIONS,
        approval: "automatic",
        requestId: "perm_1",
        gate,
        emit,
        reason: "edit file",
        payload: { tool: "edit" },
        now: 10,
      }),
    ).resolves.toEqual({ outcome: "selected", optionId: "once" });

    await session.abort();

    expect(notified).toEqual(["session/cancel"]);
    expect(session.listPendingPermissions()).toEqual([]);
    expect(events.map((event) => event.type)).toEqual(["permission_request"]);
  });
});
