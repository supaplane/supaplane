import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  ScheduledTaskSchema,
  SupaplaneError,
  TaskRequestSchema,
  type ScheduledTask,
  type TaskRequest,
  type SessionState,
} from "@echohello/protocol";
import type { AgentManager } from "./agent/agent-manager.js";
import { deterministicWorkspaceId } from "./project-registry.js";
import type { WorkspaceRegistry } from "./workspace-registry.js";

type Target = Pick<
  ScheduledTask,
  "sessionId" | "workspaceId" | "cwd" | "providerId" | "restartTarget"
>;
type Agents = Pick<AgentManager, "send" | "getSession"> &
  Partial<Pick<AgentManager, "restartTarget" | "restoreScheduled">>;
type Workspaces = Pick<WorkspaceRegistry, "get"> & Partial<Pick<WorkspaceRegistry, "restore">>;

function conflict(message: string): never {
  throw new SupaplaneError({ code: "conflict", message });
}

const MINUTE_MS = 60_000;
const TASK_LIMIT = 50;
const RESTORE_TIMEOUT = 45_000;

// null means a confirmed non-repository; undefined means verification failed.
function gitRef(cwd: string): string | null | undefined {
  const git = (...args: string[]) =>
    spawnSync("git", args, {
      cwd,
      encoding: "utf8",
      timeout: 1500,
      windowsHide: true,
      env: {
        ...process.env,
        LC_ALL: "C",
        GIT_DIR: undefined,
        GIT_WORK_TREE: undefined,
        GIT_COMMON_DIR: undefined,
      },
    });
  const branch = git("symbolic-ref", "--quiet", "HEAD");
  if (branch.status === 0) return branch.stdout.trim() || undefined;
  if (
    branch.status === 128 &&
    branch.stderr.startsWith("fatal: not a git repository (or any of the parent directories)")
  )
    return null;
  if (branch.status !== 1) return undefined;
  const detached = git("rev-parse", "--verify", "HEAD");
  return detached.status === 0 ? detached.stdout.trim() || undefined : undefined;
}

export class TaskScheduler {
  private readonly agents: Agents;
  private readonly workspaces: Workspaces;
  private readonly pending = new Map<ScheduledTask, number>();
  private readonly file: string;
  private tasks: ScheduledTask[] = [];
  private snapshot: string | null = null;
  private fault: string | null = null;
  private stopped = false;

  constructor(home: string, agents: Agents, workspaces: Workspaces) {
    this.agents = agents;
    this.workspaces = workspaces;
    this.file = join(home, "scheduled-tasks.json");
    try {
      // Keep everything paused until the authenticated daemon explicitly restores.
      if (existsSync(this.file)) {
        this.snapshot = readFileSync(this.file, "utf8");
        const saved = ScheduledTaskSchema.array().max(TASK_LIMIT).parse(JSON.parse(this.snapshot));
        if (new Set(saved.map((t) => t.id)).size !== saved.length) {
          conflict("Duplicate schedule ids.");
        }
        let migrated = false;
        this.tasks = saved.map((rawTask) => {
          const task = this.#migrateLegacyWorkspace(rawTask);
          if (task !== rawTask) migrated = true;
          const paused: ScheduledTask = {
            ...task,
            nextRun: null,
            last:
              task.last?.outcome === "Running"
                ? { ...task.last, outcome: "Interrupted" }
                : task.last?.outcome === "Finished"
                  ? { ...task.last, outcome: "Result unknown" }
                  : task.last,
          };
          if (
            task.nextRun !== null &&
            task.resumeAfterRestart &&
            task.last?.outcome !== "Running"
          ) {
            this.pending.set(paused, task.nextRun);
          }
          return paused;
        });
        if (migrated) this.save(this.tasks);
      }
    } catch {
      this.fault = "Could not read scheduled-tasks.json. Scheduling is disabled.";
    }
  }

  /** Rebind legacy sequential `ws_<n>` IDs to the deterministic ID for the exact same cwd. */
  #migrateLegacyWorkspace(task: ScheduledTask): ScheduledTask {
    if (!/^ws_\d+$/.test(task.workspaceId)) return task;
    const legacy = this.workspaces.get(task.workspaceId);
    if (legacy !== undefined && legacy.cwd !== task.cwd) return task;
    const deterministic = deterministicWorkspaceId(task.cwd);
    const existing = this.workspaces.get(deterministic);
    if (existing !== undefined && existing.cwd !== task.cwd) return task;
    return { ...task, workspaceId: deterministic };
  }

  async restore(): Promise<void> {
    if (!this.pending.size || this.fault || this.stopped) return;
    const candidates = [...this.pending];
    this.pending.clear();
    // Claim before opening providers. A crash during verification leaves tasks paused.
    this.save(this.tasks);
    for (const [task, due] of candidates) {
      const current = (): boolean => !this.fault && !this.stopped && this.tasks.includes(task);
      if (!current()) continue;
      const binding = task.restartTarget;
      const duplicate = candidates.some(
        ([other]) =>
          other !== task &&
          (other.sessionId === task.sessionId ||
            (other.providerId === task.providerId &&
              other.restartTarget?.upstreamId === binding?.upstreamId)),
      );
      const sameRef = (): boolean => task.gitRef !== undefined && gitRef(task.cwd) === task.gitRef;
      let restored = false;
      let expired = false;
      let timeout: NodeJS.Timeout | undefined;
      try {
        if (binding && !duplicate && sameRef() && this.agents.restoreScheduled) {
          const verify = (): boolean =>
            !expired &&
            current() &&
            sameRef() &&
            this.workspaces.restore?.(task.workspaceId, task.cwd)?.cwd === task.cwd;
          // Bound each provider startup. A late result is disposed before publication.
          restored = await Promise.race([
            this.agents.restoreScheduled(task, binding, verify),
            new Promise<false>((resolve) => {
              timeout = setTimeout(() => {
                expired = true;
                resolve(false);
              }, RESTORE_TIMEOUT);
            }),
          ]);
        }
      } catch {
        // Never fall back to starting a new session.
      } finally {
        clearTimeout(timeout);
      }
      if (!current()) continue;
      const now = Date.now();
      const interval = task.minutes * MINUTE_MS;
      const nextRun = due > now ? due : due + (1 + Math.floor((now - due) / interval)) * interval;
      const ref = gitRef(task.cwd);
      const updated: ScheduledTask =
        restored && this.target(task) && ref !== undefined && ref === task.gitRef
          ? { ...task, nextRun }
          : {
              ...task,
              last: {
                at: now,
                outcome:
                  ref === undefined
                    ? "Git unavailable"
                    : ref === task.gitRef
                      ? "Resume failed"
                      : "Git ref changed",
              },
            };
      this.save(this.tasks.map((item) => (item === task ? updated : item)));
    }
  }

  private save(tasks: ScheduledTask[]): void {
    if (this.stopped || this.fault) return;
    const tmp = `${this.file}.${randomUUID()}.tmp`;
    const lock = `${this.file}.lock`;
    try {
      writeFileSync(lock, String(process.pid), { mode: 0o600, flag: "wx" });
    } catch {
      this.fault = "Could not lock scheduled-tasks.json. Scheduling is disabled.";
      return;
    }
    try {
      const current = existsSync(this.file) ? readFileSync(this.file, "utf8") : null;
      if (current !== this.snapshot) {
        this.fault =
          "Another process changed scheduled-tasks.json. Scheduling is disabled. Restart the daemon.";
        return;
      }
      const contents = JSON.stringify(tasks);
      writeFileSync(tmp, contents, { mode: 0o600, flag: "wx" });
      renameSync(tmp, this.file);
      this.snapshot = contents;
      this.tasks = tasks;
    } catch {
      this.fault = "Could not save scheduled-tasks.json. Scheduling is disabled.";
    } finally {
      try {
        rmSync(lock);
      } catch {
        this.fault = "Could not release the schedule lock. Scheduling is disabled.";
      }
    }
  }

  private target(t: Target): SessionState | undefined {
    const session = this.agents.getSession(t.sessionId);
    if (
      session?.sessionId === t.sessionId &&
      session.workspaceId === t.workspaceId &&
      session.providerId === t.providerId &&
      this.workspaces.get(t.workspaceId)?.cwd === t.cwd
    ) {
      if (t.restartTarget) {
        const live = this.agents.restartTarget?.(t);
        if (
          !live ||
          live.fingerprint !== t.restartTarget.fingerprint ||
          live.upstreamId !== t.restartTarget.upstreamId
        )
          return;
      }
      return session;
    }
    return undefined;
  }

  request(input: unknown): ScheduledTask[] {
    if (this.stopped || this.fault) conflict(this.fault ?? "Scheduler stopped.");
    const parsed = TaskRequestSchema.safeParse(input);
    if (!parsed.success) {
      throw new SupaplaneError({
        code: "bad_request",
        message: "Check the schedule, session and automatic run consent.",
      });
    }
    const r = parsed.data;
    if (r.action === "list") return this.tasks;
    const old = r.action === "create" ? undefined : this.tasks.find((t) => t.id === r.id);
    if (r.action !== "create" && !old) conflict("Task no longer exists.");
    if (r.action === "pause" || r.action === "delete") {
      this.save(
        r.action === "delete"
          ? this.tasks.filter((t) => t.id !== r.id)
          : this.tasks.map((t) => (t.id === r.id ? { ...t, nextRun: null } : t)),
      );
    } else this.activate(r, old);
    if (this.fault) conflict(this.fault);
    return this.tasks;
  }

  private activate(
    r: Extract<TaskRequest, { action: "create" | "resume" }>,
    old: ScheduledTask | undefined,
  ): void {
    if (!this.target(r) || (old && (old.cwd !== r.cwd || old.providerId !== r.providerId))) {
      conflict("Choose a session in the original workspace with the same provider.");
    }
    if (old && (old.nextRun !== null || old.last?.outcome === "Running")) {
      conflict("Task is already active.");
    }
    if (
      this.tasks.some(
        (t) => t.sessionId === r.sessionId && (t.nextRun !== null || t.last?.outcome === "Running"),
      )
    ) {
      conflict("This session already has an active task.");
    }
    if (!old && this.tasks.length >= TASK_LIMIT) {
      conflict("Delete a task before adding another (limit 50).");
    }
    const ref = gitRef(r.cwd);
    if (ref === undefined) conflict("Cannot verify Git state in this workspace.");
    const restartTarget = r.resumeAfterRestart ? this.agents.restartTarget?.(r) : undefined;
    if (r.resumeAfterRestart && !restartTarget) {
      conflict(
        "Cannot verify a unique saved Claude or OpenCode session. Choose another session or turn off restart recovery.",
      );
    }
    const task = ScheduledTaskSchema.parse({
      ...old,
      ...r,
      resumeAfterRestart: r.resumeAfterRestart === true,
      restartTarget,
      gitRef: ref,
      id: old?.id ?? randomUUID(),
      last: old?.last ?? null,
      nextRun: null,
    });
    task.nextRun = Date.now() + task.minutes * MINUTE_MS;
    this.save([task, ...this.tasks.filter((t) => t.id !== task.id)]);
  }

  tick(now = Date.now()): void {
    for (const t of this.tasks) {
      if (this.fault || this.stopped) return;
      if (t.nextRun === null || now < t.nextRun) continue;
      const session = this.target(t);
      const interval = t.minutes * MINUTE_MS;
      let nextRun = session
        ? t.nextRun + (1 + Math.floor((now - t.nextRun) / interval)) * interval
        : null;
      if (t.last?.outcome === "Running" && session) {
        this.save(this.tasks.map((item) => (item.id === t.id ? { ...item, nextRun } : item)));
        continue;
      }
      let outcome: NonNullable<ScheduledTask["last"]>["outcome"] = "Running";
      if (!session) outcome = "Target unavailable";
      else if (now - t.nextRun >= MINUTE_MS) outcome = "Skipped · asleep";
      else if (session.pendingPermission || !["idle", "done"].includes(session.status))
        outcome = "Skipped · busy";
      else {
        const ref = gitRef(t.cwd);
        if (ref === undefined || ref !== t.gitRef) {
          nextRun = null;
          outcome = ref === undefined ? "Git unavailable" : "Git ref changed";
        }
      }
      // Claim the occurrence before the provider can emit even a synchronous event.
      this.save(
        this.tasks.map((item) =>
          item.id === t.id ? { ...item, nextRun, last: { at: now, outcome } } : item,
        ),
      );
      if (!this.fault && outcome === "Running") void this.run(t, now);
    }
  }

  private async run(t: ScheduledTask, at: number): Promise<void> {
    try {
      await this.agents.send(t.sessionId, t.prompt);
    } catch {
      const claimed = this.tasks.find((item) => item.id === t.id);
      if (claimed?.last?.at === at && claimed.last.outcome === "Running")
        this.finish(t.sessionId, "Failed");
    }
  }

  observe(session: SessionState): void {
    // Session events have no turn id. Even an abort can emit idle.
    if (session.status === "error") this.finish(session.sessionId, "Session error");
    if (session.status === "idle" || session.status === "done") {
      this.finish(session.sessionId, "Result unknown");
    }
  }

  private finish(sessionId: string, outcome: "Failed" | "Result unknown" | "Session error"): void {
    const task = this.tasks.find((t) => t.sessionId === sessionId && t.last?.outcome === "Running");
    if (!task?.last) return;
    const last = { ...task.last, outcome };
    this.save(this.tasks.map((t) => (t === task ? { ...t, last } : t)));
  }

  stop(): void {
    this.stopped = true;
  }
}
