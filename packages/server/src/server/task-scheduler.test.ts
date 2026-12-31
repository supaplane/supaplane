import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultPolicyForRole, type SessionState } from "@echohello/protocol";
import { pino } from "pino";
import { AgentManager } from "./agent/agent-manager.js";
import type { AgentClient, AgentSession } from "./agent/agent-sdk-types.js";
import { HandleStore } from "./agent/handle-store.js";
import { WorkspaceRegistry } from "./workspace-registry.js";
import { TaskScheduler } from "./task-scheduler.js";

const homes: string[] = [];

async function scheduledProvider() {
  const home = mkdtempSync(join(tmpdir(), "supaplane-resume-"));
  homes.push(home);
  const store = new HandleStore(home);
  const handle = {
    provider: "claude",
    sessionId: "test-upstream",
    metadata: { cwd: home, modeId: "default" },
  };
  const send = vi.fn<AgentSession["send"]>().mockResolvedValue(undefined);
  const dispose = vi.fn<AgentSession["dispose"]>().mockResolvedValue(undefined);
  const session = { send, dispose, abort: async () => undefined };
  const provider = {
    providerId: handle.provider,
    createSession: vi.fn<AgentClient["createSession"]>(async () => ({ session, handle })),
    resumeSession: vi.fn<AgentClient["resumeSession"]>(async (args) => ({
      session,
      handle: args.handle,
    })),
    listImportableSessions: vi.fn<AgentClient["listImportableSessions"]>(async () => [
      { sessionId: handle.sessionId, cwd: home, updatedAt: 1 },
    ]),
    listModels: async () => [],
    listModes: async () => [],
  } satisfies AgentClient;
  function boot() {
    const agents = new AgentManager({ handleStore: store, logger: pino({ level: "silent" }) });
    agents.registerProvider(provider);
    const workspaces = new WorkspaceRegistry();
    const scheduler = new TaskScheduler(home, agents, workspaces);
    agents.onSessionState = (state) => scheduler.observe(state);
    return { agents, scheduler, workspaces, list: () => scheduler.request({ action: "list" }) };
  }
  const first = boot();
  first.workspaces.open(join(home, "other"));
  const { workspaceId, cwd } = first.workspaces.open(home);
  const { sessionId, providerId } = await first.agents.startSession({
    workspaceId,
    cwd,
    providerId: handle.provider,
  });
  const task = first.scheduler.request({
    action: "create",
    sessionId,
    providerId,
    workspaceId,
    cwd,
    name: "Check",
    minutes: 60,
    prompt: "Check changes",
    consent: true,
    resumeAfterRestart: true,
  })[0]!;
  first.scheduler.stop();
  await first.agents.disposeAll();
  dispose.mockClear();
  return { boot, task, provider, session, store, handle, home };
}

function setup() {
  const home = mkdtempSync(join(tmpdir(), "supaplane-tasks-"));
  homes.push(home);
  const workspaces = new WorkspaceRegistry();
  const { workspaceId, cwd } = workspaces.open(home);
  const session: SessionState = {
    sessionId: "session",
    workspaceId,
    providerId: "claude",
    startedAt: 1,
    updatedAt: 1,
    forkCount: 0,
    status: "idle",
  };
  const agents = {
    send: vi
      .fn<(sessionId: string, prompt: string) => Promise<void>>()
      .mockResolvedValue(undefined),
    getSession: (id: string) => (id === session.sessionId ? session : undefined),
  };
  const restart = () => new TaskScheduler(home, agents, workspaces);
  const scheduler = restart();
  const target = { sessionId: session.sessionId, providerId: session.providerId, workspaceId, cwd };
  const create = {
    ...target,
    name: "Review",
    prompt: "Review changes",
    minutes: 1,
    consent: true,
    action: "create",
  };
  const list = () => scheduler.request({ action: "list" });
  return { home, scheduler, agents, create, list, session, workspaces, restart, target };
}

describe("daemon schedules", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
  });

  it("resumes the exact saved conversation once and delivers only the next future occurrence", async () => {
    const { boot, task, provider, session, handle } = await scheduledProvider();
    vi.spyOn(Date, "now").mockReturnValue(task.nextRun! + 1000);
    const { scheduler, workspaces, agents, list } = boot();
    const onPrompt = vi.fn<(sessionId: string, prompt: string) => void>();
    agents.onPrompt = onPrompt;
    await Promise.all([scheduler.restore(), scheduler.restore()]);
    expect(provider.createSession).toHaveBeenCalledOnce();
    expect(provider.resumeSession).toHaveBeenCalledOnce();
    expect(provider.resumeSession.mock.calls[0]?.[0]).toMatchObject({ handle, cwd: task.cwd });
    expect(workspaces.get(task.workspaceId)?.cwd).toBe(task.cwd);
    expect(workspaces.open(join(task.cwd, "new")).workspaceId).not.toBe(task.workspaceId);
    expect(agents.getSession(task.sessionId)).toMatchObject({
      workspaceId: task.workspaceId,
      providerId: task.providerId,
    });
    const due = task.nextRun! + 3600000;
    expect(list()[0]?.nextRun).toBe(due);
    scheduler.tick(due - 1);
    expect(session.send).not.toHaveBeenCalled();
    scheduler.tick(due);
    scheduler.tick(due);
    expect(session.send).toHaveBeenCalledOnce();
    expect(session.send).toHaveBeenCalledWith(task.prompt, undefined);
    expect(onPrompt.mock.calls).toEqual([[task.sessionId, task.prompt]]);
    expect(onPrompt.mock.invocationCallOrder[0]).toBeLessThan(
      session.send.mock.invocationCallOrder[0]!,
    );
    scheduler.stop();
    await agents.disposeAll();
    const interrupted = boot();
    await interrupted.scheduler.restore();
    expect(interrupted.list()[0]).toMatchObject({
      nextRun: null,
      last: { outcome: "Interrupted" },
    });
    expect(provider.resumeSession).toHaveBeenCalledOnce();
  });

  it("does not offer restart recovery for coordinated sessions", async () => {
    const { boot, home } = await scheduledProvider();
    const offered: Record<string, boolean> = {};
    for (const coordinated of [true, false]) {
      const { agents, workspaces, scheduler } = boot();
      const { workspaceId, cwd } = workspaces.open(home);
      const started = await agents.startSession({
        workspaceId,
        cwd,
        providerId: "claude",
        ...(coordinated ? { role: "worker" as const, policy: defaultPolicyForRole("worker") } : {}),
      });
      offered[coordinated ? "worker" : "standalone"] =
        agents.restartTarget({ ...started, cwd }) !== undefined;
      scheduler.stop();
      await agents.disposeAll();
    }
    expect(offered).toEqual({ worker: false, standalone: true });
  });

  it.each(["workspace", "handle", "ref", "history", "alias", "returned id", "pause"] as const)(
    "fails closed during restart on %s mismatch or cancellation",
    async (reason) => {
      const { boot, task, provider, session, store, handle, home } = await scheduledProvider();
      const { scheduler, workspaces, agents, list } = boot();
      // Workspace IDs are derived from the cwd, so a mismatch means the ID now names another directory.
      if (reason === "workspace")
        vi.spyOn(workspaces, "restore").mockImplementation((workspaceId) => ({
          ...workspaces.open(join(home, "other")),
          workspaceId,
        }));
      if (reason === "handle")
        await store.save(home, { ...handle, metadata: { ...handle.metadata, modeId: "changed" } });
      if (reason === "ref") execFileSync("git", ["init", "-q", "-b", "changed"], { cwd: home });
      if (reason === "history") provider.listImportableSessions.mockResolvedValueOnce([]);
      if (reason === "alias")
        await agents.resumeSession({ cwd: home, workspaceId: task.workspaceId, handle });
      provider.resumeSession.mockClear();
      if (reason === "returned id")
        provider.resumeSession.mockResolvedValueOnce({
          session,
          handle: { ...handle, sessionId: "different" },
        });
      if (reason === "pause")
        provider.resumeSession.mockImplementationOnce(async () => {
          scheduler.request({ action: "pause", id: task.id });
          return { session, handle };
        });
      await scheduler.restore();
      scheduler.tick(task.nextRun!);
      expect(list()[0]?.nextRun).toBeNull();
      expect(agents.getSession(task.sessionId)).toBeUndefined();
      expect(session.send).not.toHaveBeenCalled();
      const attempts = reason === "returned id" || reason === "pause" ? 1 : 0;
      expect(session.dispose).toHaveBeenCalledTimes(attempts);
      expect(provider.resumeSession).toHaveBeenCalledTimes(attempts);
      expect(provider.createSession).toHaveBeenCalledOnce();
      await agents.disposeAll();
    },
  );

  it("requires explicit consent, a matching workspace and only one active schedule per session", () => {
    const { scheduler, create, workspaces } = setup();
    for (const patch of [
      { consent: false },
      { minutes: 0 },
      { prompt: " " },
      { cwd: "/" },
      { workspaceId: workspaces.open("/").workspaceId, cwd: "/" },
      { providerId: "other" },
    ]) {
      expect(() => scheduler.request({ ...create, ...patch })).toThrow();
    }
    scheduler.request(create);
    expect(() => scheduler.request(create)).toThrow(/active task/);
  });

  it("claims once, waits for the matching session outcome and skips missed intervals", () => {
    const { scheduler, agents, session, create, list } = setup();
    const due = scheduler.request(create)[0]!.nextRun!;
    scheduler.tick(due - 1);
    expect(agents.send).not.toHaveBeenCalled();
    scheduler.tick(due);
    scheduler.tick(due);
    scheduler.observe({ ...session, sessionId: "another" });
    scheduler.tick(due + 60000);
    expect(agents.send).toHaveBeenCalledWith(session.sessionId, create.prompt);
    expect(list()[0]?.last?.outcome).toBe("Running");
    scheduler.observe(session);
    expect(list()[0]?.last?.outcome).toBe("Result unknown");
    scheduler.tick(due + 65000);
    expect(agents.send).toHaveBeenCalledOnce();
    scheduler.tick(due + 180000);
    expect(list()[0]?.last?.outcome).toBe("Skipped · asleep");
    expect(list()[0]?.nextRun).toBe(due + 240000);
    expect(agents.send).toHaveBeenCalledOnce();
  });

  it("skips busy sessions and records provider errors", async () => {
    const { scheduler, agents, session, create, list } = setup();
    const due = scheduler.request(create)[0]!.nextRun!;
    session.status = "waiting";
    scheduler.tick(due);
    expect(agents.send).not.toHaveBeenCalled();
    expect(list()[0]?.last?.outcome).toBe("Skipped · busy");
    session.status = "idle";
    agents.send.mockRejectedValueOnce(new TypeError("provider failure"));
    scheduler.tick(due + 60000);
    await Promise.resolve();
    expect(list()[0]?.last?.outcome).toBe("Failed");
  });

  it("migrates legacy sequential workspace IDs to the deterministic ID for the same cwd", () => {
    const { home, scheduler, restart, create, target } = setup();
    const task = scheduler.request(create)[0]!;
    expect(task.workspaceId).toBe(target.workspaceId);
    scheduler.stop();
    const file = join(home, "scheduled-tasks.json");
    const saved = JSON.parse(readFileSync(file, "utf8")) as Array<{ workspaceId: string }>;
    saved[0]!.workspaceId = "ws_42";
    writeFileSync(file, JSON.stringify(saved));

    const restored = restart();
    expect(restored.request({ action: "list" })[0]).toMatchObject({
      id: task.id,
      cwd: task.cwd,
      workspaceId: target.workspaceId,
    });
    const persisted = JSON.parse(readFileSync(file, "utf8")) as Array<{ workspaceId: string }>;
    expect(persisted[0]?.workspaceId).toBe(target.workspaceId);
    restored.stop();
  });

  it("persists without replay on restart, requires consent to resume, pauses and deletes", () => {
    const { scheduler, restart, agents, create, target } = setup();
    const { id, nextRun } = scheduler.request(create)[0]!;
    scheduler.tick(nextRun!);
    scheduler.stop();
    const restored = restart();
    expect(restored.request({ action: "list" })[0]).toMatchObject({
      id,
      nextRun: null,
      last: { outcome: "Interrupted" },
    });
    restored.tick(nextRun! + 60000);
    const resume = { action: "resume", id, ...target };
    expect(() => restored.request(resume)).toThrow();
    const due = restored.request({ ...resume, consent: true })[0]!.nextRun!;
    restored.request({ action: "pause", id });
    restored.tick(due);
    expect(agents.send).toHaveBeenCalledOnce();
    restored.request({ action: "delete", id });
    expect(restart().request({ action: "list" })).toEqual([]);
  });

  it("fails closed on unreadable task data", () => {
    const { home, restart } = setup();
    writeFileSync(join(home, "scheduled-tasks.json"), "oops");
    expect(() => restart().request({ action: "list" })).toThrow(/disabled/);
  });

  it("pauses on branch changes, captures a detached commit on resume and detects detached movement", () => {
    const { home, scheduler, agents, create, target, list } = setup();
    const git = (...args: string[]) =>
      execFileSync(
        "git",
        [
          "-c",
          "user.name=Test",
          "-c",
          "user.email=test@example.org",
          "-c",
          "commit.gpgsign=false",
          "-c",
          "core.hooksPath=/dev/null",
          ...args,
        ],
        { cwd: home, encoding: "utf8" },
      ).trim();
    git("init", "-q", "-b", "main");
    git("commit", "--allow-empty", "-qm", "initial");
    const task = scheduler.request(create)[0]!;
    expect(task.gitRef).toBe("refs/heads/main");
    git("checkout", "-qb", "different");
    scheduler.tick(task.nextRun!);
    expect(list()[0]).toMatchObject({ nextRun: null, last: { outcome: "Git ref changed" } });
    git("checkout", "--detach", "-q");
    const resumed = scheduler.request({
      ...target,
      action: "resume",
      id: task.id,
      consent: true,
    })[0]!;
    expect(resumed.gitRef).toBe(git("rev-parse", "HEAD"));
    git("commit", "--allow-empty", "-qm", "moved");
    scheduler.tick(resumed.nextRun!);
    expect(list()[0]).toMatchObject({ nextRun: null, last: { outcome: "Git ref changed" } });
    expect(agents.send).not.toHaveBeenCalled();
  });

  it("pauses when the workspace is no longer readable", () => {
    const { home, scheduler, create, agents, list } = setup();
    const due = scheduler.request(create)[0]!.nextRun!;
    writeFileSync(join(home, ".git"), "gitdir: missing\n");
    scheduler.tick(due);
    expect(list()[0]).toMatchObject({ nextRun: null, last: { outcome: "Git unavailable" } });
    expect(agents.send).not.toHaveBeenCalled();
  });

  it("does not assign a manual turn or a late rejection to a different occurrence", async () => {
    const { scheduler, create, session, agents, list } = setup();
    let rejectSend!: (reason: unknown) => void;
    agents.send.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectSend = reject;
        }),
    );
    const due = scheduler.request(create)[0]!.nextRun!;
    scheduler.tick(due);
    scheduler.observe({ ...session, status: "idle" });
    scheduler.observe({ ...session, status: "done" });
    expect(list()[0]?.last?.outcome).toBe("Result unknown");
    scheduler.tick(due + 60000);
    rejectSend(new TypeError("aborted"));
    await Promise.resolve();
    expect(list()[0]?.last?.outcome).toBe("Running");
    scheduler.observe({ ...session, status: "error" });
    expect(list()[0]?.last?.outcome).toBe("Session error");
  });

  it("rejects stale writes and stale claims across daemons sharing a home", () => {
    const { scheduler, restart, create, agents } = setup();
    const stale = restart();
    const task = scheduler.request(create)[0]!;
    expect(() => stale.request({ ...create, name: "Other" })).toThrow(/Another process/);
    const other = restart();
    other.request({ action: "delete", id: task.id });
    scheduler.tick(task.nextRun!);
    expect(agents.send).not.toHaveBeenCalled();
    expect(() => scheduler.request({ action: "list" })).toThrow(/Another process/);
    expect(restart().request({ action: "list" })).toEqual([]);
  });

  it("does not dispatch when a concurrent writer holds the lock", () => {
    const { scheduler, home, create, agents, restart } = setup();
    const task = scheduler.request(create)[0]!;
    writeFileSync(join(home, "scheduled-tasks.json.lock"), "busy");
    scheduler.tick(task.nextRun!);
    expect(agents.send).not.toHaveBeenCalled();
    expect(() => scheduler.request({ action: "list" })).toThrow(/lock/);
    expect(restart().request({ action: "list" })[0]?.last).toBeNull();
  });
});
