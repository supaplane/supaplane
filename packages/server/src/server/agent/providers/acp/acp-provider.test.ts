import type { ChildProcess } from "node:child_process";

import type { ActiveSession, ClientConnection } from "@agentclientprotocol/sdk";
import { describe, expect, it } from "vitest";

import type { AgentEventSink, SessionScopedEvent } from "../../agent-sdk-types.js";
import { AcpAgentSession } from "./acp-provider.js";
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
