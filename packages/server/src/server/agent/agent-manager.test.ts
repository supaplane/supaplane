import { mkdtemp, writeFile, unlink, symlink } from "node:fs/promises";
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
  emit?: AgentEventSink;
  post?: CreateSessionArgs["postMedia"];

  createSession(_args: CreateSessionArgs, _emit: AgentEventSink): Promise<AgentSessionHandle> {
    const session = new HoldingSession();
    this.last = session;
    this.emit = _emit;
    this.post = _args.postMedia;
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
    const second = session.gate.wait("perm_2", options, {
      reason: "run",
      payload: { options },
      ts: 43,
    });
    const listed = manager.listSessions();
    expect(listed[0]?.pendingPermissionCount).toBe(2);
    expect(listed).toHaveLength(1);
    expect(listed[0]?.pendingPermission).toEqual({
      requestId: "perm_1",
      reason: "edit file",
      payload: { options },
      ts: 42,
    });
    manager.resolvePermission("perm_1", "deny");
    await expect(pending).resolves.toEqual({ outcome: "selected", optionId: "no" });
    expect(manager.listSessions()[0]?.pendingPermissionCount).toBe(1);
    manager.resolvePermission("perm_2", "deny");
    await second;
    expect(manager.listSessions()[0]?.pendingPermission).toBeUndefined();
    expect(() => manager.resolvePermission("perm_1", "allow")).toThrow(
      /Unknown permission request/,
    );
  });
});

it("restores a visual reply under the resumed session ID", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "visual-"));
  const manager = new AgentManager({ handleStore: new HandleStore(cwd), logger: silentLogger });
  const provider = new HoldingClient();
  manager.registerProvider(provider);
  const first = await manager.startSession({ workspaceId: "ws", cwd, providerId: "fake" });
  const render = { title: "Cost", html: "<b>42</b>", fallback: "42" };
  provider.emit?.({ type: "message.final", partId: "a", ts: 1, text: "Before" });
  provider.emit?.({ type: "message.final", partId: "b", ts: 2, text: "42", render });
  provider.emit?.({ type: "message.final", partId: "c", ts: 3, text: "After" });
  provider.emit?.({ type: "status", status: "idle", ts: 4 });
  await manager.disposeSession(first.sessionId);
  const resumed = await manager.resumeSession({
    workspaceId: "ws",
    cwd,
    handle: { provider: "fake", sessionId: "upstream" },
  });
  const parts = manager.visualReply(resumed.sessionId);
  expect(parts.map((p) => p.text)).toEqual(["Before", "42", "After"]);
  expect(parts[1]).toMatchObject({ sessionId: resumed.sessionId, render });
});

it("keeps captured media scoped across reconnect and resume", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "media-"));
  const manager = new AgentManager({ handleStore: new HandleStore(cwd), logger: silentLogger });
  const provider = new HoldingClient();
  manager.registerProvider(provider);
  const first = await manager.startSession({ workspaceId: "ws", cwd, providerId: "fake" });
  const png =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const path = join(cwd, "chart.png");
  await writeFile(path, Buffer.from(png, "base64"));
  await symlink(path, join(cwd, "alias.png"));
  await writeFile(join(cwd, "fake.png"), "<svg>not a PNG</svg>");
  for (const input of ["../chart.png", path, "alias.png", "fake.png"]) {
    await expect(provider.post?.({ items: [{ path: input, alt: "Chart" }] })).rejects.toThrow();
  }
  await provider.post?.({ items: [{ path: "chart.png", alt: "Chart" }] });
  await unlink(path);
  provider.emit?.({ type: "status", status: "idle", ts: 4 });
  const id = manager.visualReply(first.sessionId)[0]?.media?.[0]?.id ?? "";
  expect(await manager.mediaStore(first.sessionId).read(id)).toEqual({
    base64: png,
    mime: "image/png",
  });
  await expect(
    new HandleStore(cwd).media(cwd, { sessionId: "other", provider: "fake" }).read(id),
  ).rejects.toThrow();
  await manager.disposeSession(first.sessionId);
  const resumed = await manager.resumeSession({
    workspaceId: "ws",
    cwd,
    handle: { provider: "fake", sessionId: "upstream" },
  });
  expect(manager.visualReply(resumed.sessionId)[0]?.media?.[0]?.id).toBe(id);
  expect((await manager.mediaStore(resumed.sessionId).read(id)).base64).toBe(png);
});
