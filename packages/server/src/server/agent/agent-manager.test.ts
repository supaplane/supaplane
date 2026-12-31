import { mkdtemp, writeFile, unlink, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Logger } from "pino";
import { describe, expect, it, vi } from "vitest";
import { defaultPolicyForRole } from "@echohello/protocol";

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

  steer(): Promise<void> {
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

it("applies pre/post clean-tree verification to steering", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "steer-guardrail-"));
  let tree = "clean";
  const readDirtyTree = vi.fn<() => Promise<string | null>>(async () => tree);
  const manager = new AgentManager({
    handleStore: new HandleStore(cwd),
    logger: silentLogger,
    readDirtyTree,
  });
  const provider = new HoldingClient();
  manager.registerProvider(provider);
  const started = await manager.startSession({
    workspaceId: "ws",
    cwd,
    providerId: "fake",
    role: "reviewer",
    policy: defaultPolicyForRole("reviewer"),
  });
  const session = clientSession(provider);
  const abort = vi.spyOn(session, "abort");
  vi.spyOn(session, "steer").mockImplementation(async () => {
    tree = "dirty";
  });
  const errors: string[] = [];
  manager.onAgentEvent = (event) => {
    if (event.type === "error") errors.push(event.message);
  };

  await manager.steer(started.sessionId, "continue review");

  expect(readDirtyTree).toHaveBeenCalledTimes(2);
  expect(abort).toHaveBeenCalledOnce();
  expect(errors.some((message) => message.startsWith("Read-only guardrail"))).toBe(true);
  await manager.disposeAll();
});

it("fails closed before send or steer when restricted snapshots are unavailable", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "snapshot-unavailable-"));
  const manager = new AgentManager({
    handleStore: new HandleStore(cwd),
    logger: silentLogger,
    readDirtyTree: async () => null,
  });
  const provider = new HoldingClient();
  manager.registerProvider(provider);
  const started = await manager.startSession({
    workspaceId: "ws",
    cwd,
    providerId: "fake",
    role: "reviewer",
    policy: defaultPolicyForRole("reviewer"),
  });
  const session = clientSession(provider);
  const send = vi.spyOn(session, "send");
  const steer = vi.spyOn(session, "steer");

  await expect(manager.send(started.sessionId, "review")).rejects.toThrow(/state is unavailable/);
  await expect(manager.steer(started.sessionId, "review")).rejects.toThrow(/state is unavailable/);
  expect(send).not.toHaveBeenCalled();
  expect(steer).not.toHaveBeenCalled();
  await manager.disposeAll();
});

it("rejects duplicate in-flight resume IDs", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "duplicate-resume-"));
  const manager = new AgentManager({ handleStore: new HandleStore(cwd), logger: silentLogger });
  const provider = new HoldingClient();
  manager.registerProvider(provider);
  let markStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  let release!: () => void;
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  provider.resumeSession = vi.fn<AgentClient["resumeSession"]>(async () => {
    markStarted();
    await barrier;
    return {
      session: new HoldingSession(),
      handle: { provider: "fake", sessionId: "upstream", metadata: { cwd } },
    };
  });
  const args = {
    sessionId: "ses_duplicate",
    workspaceId: "ws",
    cwd,
    handle: { provider: "fake", sessionId: "upstream", metadata: { cwd } },
  };

  const first = manager.resumeSession(args);
  await started;
  await expect(manager.resumeSession(args)).rejects.toThrow(/Session already exists/);
  release();
  await expect(first).resolves.toMatchObject({ sessionId: "ses_duplicate" });
  await manager.disposeAll();
});

function clientSession(provider: HoldingClient): HoldingSession {
  const session = provider.last;
  if (session === undefined) throw new Error("session was not created");
  return session;
}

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
