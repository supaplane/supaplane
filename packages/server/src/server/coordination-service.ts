import { randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";

import type { Logger } from "pino";
import {
  CONTEXT_RPCS,
  COORDINATION_RPCS,
  ContextRpcName,
  contextEventTopics,
  CoordinatorEnsureArgsSchema,
  defaultPolicyForRole,
  ReviewerSpawnArgsSchema,
  SessionPolicySchema,
  SupaplaneError,
  WORKER_REPORT_SUMMARY_MAX_BYTES,
  WorkerInterruptArgsSchema,
  WorkerListArgsSchema,
  WorkerMessageArgsSchema,
  WorkerReportArgsSchema,
  WorkerReportSchema,
  WorkerRouteFeedbackArgsSchema,
  WorkerSpawnArgsSchema,
  type WorkerSpawnArgs,
  type ContextChange,
  type CoordinationRpcName,
  type ProjectState,
  type ReviewFinding,
  type ServerEvent,
  type SessionPolicy,
  type SessionRole,
  type SessionState,
  type SessionStatus,
  type WorkerReport,
  type WorkerVerification,
  type WorkspaceState,
  WorkerStopArgsSchema,
} from "@echohello/protocol";

import type { AgentManager } from "./agent/agent-manager.js";
import type { CoordinationToolBridge } from "./agent/agent-sdk-types.js";
import {
  allowedRpcsForRole,
  assertCapabilityAllowed,
  assertNoAgentChosenMode,
  assertWorkerNamespaceBranch,
  CapabilityTokenStore,
  isWorkerNamespaceBranch,
  type CapabilityTokenGrant,
} from "./capability-tokens.js";
import { allowedContextRpcsForRole, assertContextRpcAllowed } from "./project-context-acl.js";
import type { ProjectContextStore } from "./project-context-store.js";
import type { ProjectRegistry } from "./project-registry.js";
import {
  persistedRecordToSessionState,
  type PersistedSessionRecord,
  type SessionRecordStore,
} from "./session-record-store.js";
import type { WorktreeService } from "./worktree-service.js";

const SESSION_ID_BYTES = 9;
const REPORT_ID_BYTES = 8;
const SLUG_BYTES = 4;

/** Build the loopback coordination base URL, bracketing IPv6 and unwrapping wildcards. */
export function coordinationBaseUrl(listenHost: string, port: number): string {
  const mapped =
    listenHost === "0.0.0.0" || listenHost === "*"
      ? "127.0.0.1"
      : listenHost === "::" || listenHost === "[::]"
        ? "::1"
        : listenHost;
  const bare = mapped.startsWith("[") && mapped.endsWith("]") ? mapped.slice(1, -1) : mapped;
  const host = bare.includes(":") ? `[${bare}]` : bare;
  return `http://${host}:${port}`;
}

/** Argument naming the supervised session each coordinator RPC acts on. */
const COORDINATOR_TARGET_FIELD: Partial<Record<CoordinationRpcName, string>> = {
  "worker.message": "sessionId",
  "worker.interrupt": "sessionId",
  "worker.stop": "sessionId",
  "worker.routeFeedback": "sessionId",
  "reviewer.spawn": "targetSessionId",
};

export interface CoordinationServiceOptions {
  supaplaneHome: string;
  projects: ProjectRegistry;
  sessions: SessionRecordStore;
  worktrees: WorktreeService;
  agents: AgentManager;
  contextStore?: ProjectContextStore;
  broadcast: (event: ServerEvent, topics?: readonly string[]) => void;
  logger: Logger;
}

export interface MessageDeliveryResult {
  delivered: "sent" | "steered" | "queued";
  queueDepth?: number;
  resumed: boolean;
}

type BridgedRpcName = CoordinationRpcName | ContextRpcName;
const CONTEXT_RPC_SET = new Set<string>(CONTEXT_RPCS);

const MCP_TOOL_TO_RPC: Record<string, BridgedRpcName> = {
  context_list: "context.list",
  context_search: "context.search",
  context_read: "context.read",
  context_create: "context.create",
  context_update: "context.update",
  context_delete: "context.delete",
  project_list: "project.list",
  worker_spawn: "worker.spawn",
  worker_list: "worker.list",
  worker_message: "worker.message",
  worker_interrupt: "worker.interrupt",
  worker_stop: "worker.stop",
  worker_report: "worker.report",
  worker_route_feedback: "worker.routeFeedback",
  reviewer_spawn: "reviewer.spawn",
};

const CONTEXT_RPC_TO_MCP_TOOL: Record<ContextRpcName, { name: string; description: string }> = {
  "context.list": {
    name: "context_list",
    description: "List shared project context entries and deleted ids since a revision.",
  },
  "context.search": { name: "context_search", description: "Search shared project context." },
  "context.read": { name: "context_read", description: "Read one shared project context entry." },
  "context.create": {
    name: "context_create",
    description: "Publish a decision, research note, convention or artifact to project context.",
  },
  "context.update": { name: "context_update", description: "Update project context with OCC." },
  "context.delete": { name: "context_delete", description: "Delete project context with OCC." },
};

const RPC_TO_MCP_TOOL: Record<CoordinationRpcName, { name: string; description: string }> = {
  "project.list": { name: "project_list", description: "List registered Supaplane projects." },
  "coordinator.ensure": {
    name: "coordinator_ensure",
    description: "Ensure a project coordinator session exists.",
  },
  "worker.spawn": {
    name: "worker_spawn",
    description: "Spawn an isolated worktree-backed worker session.",
  },
  "worker.list": {
    name: "worker_list",
    description: "List worker and reviewer sessions for a project.",
  },
  "worker.message": {
    name: "worker_message",
    description: "Send or steer a prompt to a worker session.",
  },
  "worker.interrupt": {
    name: "worker_interrupt",
    description: "Interrupt a running worker session.",
  },
  "worker.stop": {
    name: "worker_stop",
    description: "Stop a worker session and optionally remove its managed worktree.",
  },
  "worker.report": {
    name: "worker_report",
    description: "Submit a compact checkpoint, blocked, or done report (summary <= 1 KiB).",
  },
  "worker.routeFeedback": {
    name: "worker_route_feedback",
    description: "Route structured review findings or verification failures to a worker.",
  },
  "reviewer.spawn": {
    name: "reviewer_spawn",
    description: "Spawn a read-only detached-snapshot reviewer session for a worker.",
  },
};

/**
 * Coordinates project-level coordinator sessions, parallel worktree-backed
 * workers, read-only detached-snapshot reviewers, per-session capability token
 * ACLs, compact report delivery, fallback steering queues, and restart recovery.
 */
export class CoordinationService {
  readonly #supaplaneHome: string;
  readonly #projects: ProjectRegistry;
  readonly #sessions: SessionRecordStore;
  readonly #worktrees: WorktreeService;
  readonly #agents: AgentManager;
  readonly #contexts: ProjectContextStore | undefined;
  readonly #broadcast: (event: ServerEvent, topics?: readonly string[]) => void;
  readonly #logger: Logger;
  readonly #tokens = new CapabilityTokenStore();
  readonly #dormant = new Map<string, PersistedSessionRecord>();
  readonly #fallbackQueue = new Map<string, string[]>();
  readonly #draining = new Set<string>();
  readonly #resumes = new Map<string, Promise<SessionState>>();
  readonly #stopped = new Set<string>();
  readonly #deliveries = new Map<string, Promise<void>>();
  readonly #inFlight = new Set<Promise<void>>();
  readonly #pendingSpawns = new Map<string, number>();
  #baseUrl: string | undefined;
  #disposed = false;

  constructor(options: CoordinationServiceOptions) {
    this.#supaplaneHome = options.supaplaneHome;
    this.#projects = options.projects;
    this.#sessions = options.sessions;
    this.#worktrees = options.worktrees;
    this.#agents = options.agents;
    this.#contexts = options.contextStore;
    this.#broadcast = options.broadcast;
    this.#logger = options.logger.child({ module: "coordination-service" });

    this.#agents.onStatusChange = (sessionId, _prev, next) => {
      this.#onSessionStatusChange(sessionId, next);
    };
  }

  get tokens(): CapabilityTokenStore {
    return this.#tokens;
  }

  #assertActive(): void {
    if (this.#disposed) {
      throw new SupaplaneError({
        code: "conflict",
        message: "Coordination service is shutting down",
      });
    }
  }

  #trackMutation<T>(operation: () => Promise<T>): Promise<T> {
    this.#assertActive();
    const promise = operation();
    const tracked = promise
      .then(
        () => undefined,
        () => undefined,
      )
      .finally(() => {
        this.#inFlight.delete(tracked);
      });
    this.#inFlight.add(tracked);
    return promise;
  }

  setBaseUrl(url: string): void {
    this.#baseUrl = url.replace(/\/+$/u, "");
  }

  /** Load persisted session records into memory for restart recovery. */
  async hydrate(): Promise<void> {
    const records = await this.#sessions.listAll();
    for (const record of records) {
      if (this.#agents.getSession(record.sessionId) === undefined) {
        this.#dormant.set(record.sessionId, record);
      }
    }
  }

  listProjects(): { projects: ProjectState[] } {
    return { projects: this.#projects.listProjects() };
  }

  /** Merge live sessions with dormant persisted records so state survives restarts. */
  listAllSessions(workspaceId?: string): SessionState[] {
    const byId = new Map<string, SessionState>();
    for (const record of this.#dormant.values()) {
      byId.set(record.sessionId, persistedRecordToSessionState(record, { normalizeDormant: true }));
    }
    for (const live of this.#agents.listSessions()) {
      byId.set(live.sessionId, live);
    }
    const all = [...byId.values()];
    return workspaceId === undefined ? all : all.filter((s) => s.workspaceId === workspaceId);
  }

  getSessionState(sessionId: string): SessionState | undefined {
    const live = this.#agents.getSession(sessionId);
    if (live !== undefined) return live;
    const dormant = this.#dormant.get(sessionId);
    return dormant !== undefined
      ? persistedRecordToSessionState(dormant, { normalizeDormant: true })
      : undefined;
  }

  projectIdForSession(sessionId: string): string | undefined {
    return this.getSessionState(sessionId)?.projectId;
  }

  async ensureCoordinator(rawArgs: unknown): Promise<{
    project: ProjectState;
    workspace: WorkspaceState;
    session: SessionState;
  }> {
    return this.#trackMutation(async () => {
      const args = CoordinatorEnsureArgsSchema.parse(rawArgs);
      const { project } = this.#resolveOrOpenProject(args.projectId, args.rootCwd);

      const existingId = project.coordinatorSessionId ?? undefined;
      if (existingId !== undefined) {
        const live = this.#agents.getSession(existingId);
        if (live !== undefined) {
          const workspace = this.#requireWorkspace(live.workspaceId);
          return { project, workspace, session: live };
        }
        const dormant = this.#dormant.get(existingId);
        if (dormant !== undefined) {
          const resumed = await this.#resumeDormant(dormant);
          const workspace = this.#requireWorkspace(resumed.workspaceId);
          return { project, workspace, session: resumed };
        }
      }

      const coordinatorCwd = join(
        this.#supaplaneHome,
        "projects",
        project.projectId,
        "coordinator-cwd",
      );
      await mkdir(coordinatorCwd, { recursive: true, mode: 0o700 });

      const workspace = this.#projects.open(coordinatorCwd, {
        projectId: project.projectId,
        kind: "directory",
        managedByDaemon: true,
        repoName: project.name,
        summary: "Project coordinator",
      });

      const policy: SessionPolicy = {
        ...defaultPolicyForRole("coordinator"),
        ...(args.maxConcurrentWorkers !== undefined
          ? { maxConcurrentWorkers: args.maxConcurrentWorkers }
          : {}),
        ...(args.allowedProviders !== undefined ? { allowedProviders: args.allowedProviders } : {}),
      };

      const sessionId = newSessionId();
      const grant = this.#tokens.issue({
        sessionId,
        projectId: project.projectId,
        role: "coordinator",
      });

      const contextPreamble = await this.#contextPreamble(project.projectId);
      let session: SessionState | undefined;
      let updatedProject: ProjectState | undefined;
      try {
        session = await this.#agents.startSession({
          sessionId,
          workspaceId: workspace.workspaceId,
          projectId: project.projectId,
          cwd: coordinatorCwd,
          providerId: args.providerId,
          ...(args.modelId !== undefined ? { modelId: args.modelId } : {}),
          ...(args.modeId !== undefined ? { modeId: args.modeId } : {}),
          role: "coordinator",
          title: args.title ?? `${project.name} coordinator`,
          policy,
          env: this.#sessionEnv(grant),
          coordinationTools: this.#makeToolBridge(grant),
          ...(contextPreamble ? { contextPreamble } : {}),
          ...(args.initialPrompt !== undefined ? { initialPrompt: args.initialPrompt } : {}),
        });
        updatedProject =
          this.#projects.updateProject(project.projectId, {
            coordinatorSessionId: session.sessionId,
            contextRevision: project.contextRevision + 1,
          }) ?? project;
        await this.#persistLiveSession(session.sessionId);
        this.#broadcastProject(updatedProject);
        this.#broadcastWorkspace(workspace);
        this.#broadcastSession(session);
        return { project: updatedProject, workspace, session };
      } catch (err) {
        if (session !== undefined) {
          await this.#agents.disposeSession(sessionId).catch(() => undefined);
        }
        this.#tokens.revokeBySession(sessionId);
        if (updatedProject !== undefined) {
          this.#projects.updateProject(project.projectId, {
            coordinatorSessionId: project.coordinatorSessionId ?? null,
            contextRevision: project.contextRevision,
          });
        }
        throw err;
      }
    });
  }

  async spawnWorker(
    rawArgs: unknown,
    grant?: CapabilityTokenGrant,
  ): Promise<{
    workspace: WorkspaceState;
    session: SessionState;
  }> {
    return this.#trackMutation(async () => {
      const args = WorkerSpawnArgsSchema.parse(rawArgs);
      if (grant !== undefined) assertWorkerNamespaceBranch(args.branch);
      const { project, coordinator } = this.#resolveCoordinatorContext(
        args.projectId,
        args.coordinatorSessionId,
      );

      this.#assertSpawnPolicy(coordinator, args.providerId, args.modeId, grant);
      const limit = coordinator?.policy?.maxConcurrentWorkers;
      const pending = this.#pendingSpawns.get(project.projectId) ?? 0;
      if (limit !== undefined) {
        const activeWorkers = this.listAllSessions().filter(
          (s) =>
            s.projectId === project.projectId &&
            s.role === "worker" &&
            s.status !== "done" &&
            s.status !== "error",
        );
        if (activeWorkers.length + pending >= limit) {
          throw new SupaplaneError({
            code: "conflict",
            message: `Maximum concurrent workers (${limit}) reached for project ${project.projectId}`,
          });
        }
      }

      // Reserve the slot before the first await so parallel spawns cannot exceed the limit.
      this.#pendingSpawns.set(project.projectId, pending + 1);
      try {
        return await this.#startWorker(args, project, coordinator);
      } finally {
        const remaining = (this.#pendingSpawns.get(project.projectId) ?? 1) - 1;
        if (remaining > 0) this.#pendingSpawns.set(project.projectId, remaining);
        else this.#pendingSpawns.delete(project.projectId);
      }
    });
  }

  async #startWorker(
    args: WorkerSpawnArgs,
    project: ProjectState,
    coordinator: SessionState | undefined,
  ): Promise<{ workspace: WorkspaceState; session: SessionState }> {
    const slug =
      args.worktreeSlug ??
      args.taskId ??
      (args.branch ? args.branch.replace(/[^a-zA-Z0-9._-]+/g, "-") : undefined) ??
      `worker-${randomBytes(SLUG_BYTES).toString("hex")}`;
    const branch = args.branch ?? `worker/${slug}`;
    const rootWorkspace = this.#projects
      .listWorkspaces(project.projectId)
      .find((ws) => ws.kind === "local_checkout");

    const worktree = await this.#worktrees.createManagedWorktree({
      projectId: project.projectId,
      repoCwd: project.rootCwd,
      slug,
      branch,
      ...(args.baseRef !== undefined ? { baseRef: args.baseRef } : {}),
      ...(rootWorkspace !== undefined ? { parentWorkspaceId: rootWorkspace.workspaceId } : {}),
    });

    const sessionId = newSessionId();
    const coordinatorSessionId =
      coordinator?.sessionId ?? project.coordinatorSessionId ?? undefined;
    const workerGrant = this.#tokens.issue({
      sessionId,
      projectId: project.projectId,
      role: "worker",
      ...(coordinatorSessionId !== undefined ? { coordinatorSessionId } : {}),
    });

    const contextPreamble = await this.#contextPreamble(project.projectId);
    let session: SessionState | undefined;
    try {
      session = await this.#agents.startSession({
        sessionId,
        workspaceId: worktree.workspace.workspaceId,
        projectId: project.projectId,
        cwd: worktree.worktreePath,
        providerId: args.providerId,
        ...(args.modelId !== undefined ? { modelId: args.modelId } : {}),
        ...(args.modeId !== undefined ? { modeId: args.modeId } : {}),
        role: "worker",
        ...(coordinatorSessionId !== undefined
          ? { parentSessionId: coordinatorSessionId, coordinatorSessionId }
          : {}),
        title: args.title ?? args.taskId ?? branch,
        ownership: {
          ...(args.taskId !== undefined ? { taskId: args.taskId } : {}),
          branch: worktree.branch,
          baseRef: worktree.baseRef,
          worktreePath: worktree.worktreePath,
          lastCommit: worktree.headCommit,
        },
        policy: defaultPolicyForRole("worker"),
        env: this.#sessionEnv(workerGrant),
        coordinationTools: this.#makeToolBridge(workerGrant),
        ...(contextPreamble ? { contextPreamble } : {}),
        ...(args.prompt !== undefined ? { initialPrompt: args.prompt } : {}),
      });
      await this.#persistLiveSession(session.sessionId);
      this.#broadcastWorkspace(worktree.workspace);
      this.#broadcastSession(session);
      return { workspace: worktree.workspace, session };
    } catch (err) {
      if (session !== undefined) {
        await this.#agents.disposeSession(sessionId).catch(() => undefined);
      }
      this.#tokens.revokeBySession(sessionId);
      await this.#worktrees
        .removeManagedWorktree({
          projectId: project.projectId,
          repoCwd: project.rootCwd,
          worktreePath: worktree.worktreePath,
          workspaceId: worktree.workspace.workspaceId,
          ...(worktree.branchCreated ? { deleteBranch: worktree.branch } : {}),
          force: true,
        })
        .catch((rollbackErr: unknown) => {
          this.#logger.warn(
            { err: rollbackErr, worktreePath: worktree.worktreePath },
            "failed to roll back worker worktree after session start failure",
          );
        });
      throw err;
    }
  }

  listWorkers(rawArgs: unknown): { sessions: SessionState[] } {
    const args = WorkerListArgsSchema.parse(rawArgs ?? {});
    const all = this.listAllSessions();
    const filtered = all.filter((session) => {
      if (args.projectId !== undefined && session.projectId !== args.projectId) return false;
      if (
        args.coordinatorSessionId !== undefined &&
        session.coordinatorSessionId !== args.coordinatorSessionId
      ) {
        return false;
      }
      if (args.role !== undefined) return session.role === args.role;
      return session.role === "worker" || session.role === "reviewer";
    });
    return { sessions: filtered };
  }

  async messageWorker(rawArgs: unknown): Promise<MessageDeliveryResult> {
    return this.#trackMutation(async () => {
      const args = WorkerMessageArgsSchema.parse(rawArgs);
      const { session, resumed } = await this.#ensureLiveSession(args.sessionId);
      return this.#deliverPrompt(session, args.prompt, args.mode, args.attachments, resumed);
    });
  }

  async interruptWorker(rawArgs: unknown): Promise<{ ok: true }> {
    return this.#trackMutation(async () => {
      const args = WorkerInterruptArgsSchema.parse(rawArgs);
      const session = this.getSessionState(args.sessionId);
      if (session?.role === "coordinator" || session?.role === "standalone") {
        throw new SupaplaneError({
          code: "forbidden",
          message: `Cannot interrupt ${session.role} session ${args.sessionId}`,
        });
      }
      this.#fallbackQueue.delete(args.sessionId);
      if (this.#agents.getSession(args.sessionId) === undefined) {
        throw new SupaplaneError({
          code: "not_found",
          message: `Worker session is not running: ${args.sessionId}`,
        });
      }
      await this.#agents.abort(args.sessionId);
      return { ok: true };
    });
  }

  async stopWorker(
    rawArgs: unknown,
    grant?: CapabilityTokenGrant,
  ): Promise<{ session: SessionState }> {
    return this.#trackMutation(async () => {
      const args = WorkerStopArgsSchema.parse(rawArgs);
      const managed = this.#agents.getManagedHandle(args.sessionId);
      const dormant = this.#dormant.get(args.sessionId);
      if (managed === undefined && dormant === undefined) {
        throw new SupaplaneError({
          code: "not_found",
          message: `Unknown worker session: ${args.sessionId}`,
        });
      }

      const baseState =
        managed?.state ??
        persistedRecordToSessionState(dormant!, {
          normalizeDormant: false,
        });
      const role: SessionRole = baseState.role ?? dormant?.role ?? "worker";
      if (role === "coordinator" || role === "standalone") {
        throw new SupaplaneError({
          code: "forbidden",
          message: `Cannot stop ${role} session ${args.sessionId}`,
        });
      }

      if (grant !== undefined && args.deleteBranch) {
        // Agents may only delete branches in the namespace the daemon creates for workers.
        const branch = baseState.ownership?.branch;
        if (branch === undefined || !isWorkerNamespaceBranch(branch)) {
          throw new SupaplaneError({
            code: "forbidden",
            message: `Agents can only delete worker/ branches, not ${branch ?? "an unknown branch"}`,
          });
        }
      }

      this.#stopped.add(args.sessionId);
      this.#fallbackQueue.delete(args.sessionId);
      const pendingResume = this.#resumes.get(args.sessionId);
      if (pendingResume !== undefined) await pendingResume.catch(() => undefined);
      this.#tokens.revokeBySession(args.sessionId);
      if (this.#agents.getManagedHandle(args.sessionId) !== undefined || managed !== undefined) {
        await this.#agents.disposeSession(args.sessionId);
      }

      const updatedState: SessionState = {
        ...baseState,
        status: "done",
        updatedAt: Date.now(),
      };

      const ephemeral = updatedState.ephemeral === true || role === "reviewer";
      const projectId = updatedState.projectId;
      if (projectId !== undefined) {
        if (ephemeral) {
          await this.#sessions.delete(projectId, updatedState.sessionId);
          this.#dormant.delete(updatedState.sessionId);
        } else {
          const persistedRecord: PersistedSessionRecord = {
            version: 1,
            sessionId: updatedState.sessionId,
            projectId,
            workspaceId: updatedState.workspaceId,
            cwd: managed?.cwd ?? dormant?.cwd ?? "",
            providerId: updatedState.providerId,
            ...(updatedState.modelId !== undefined ? { modelId: updatedState.modelId } : {}),
            ...(updatedState.modeId !== undefined ? { modeId: updatedState.modeId } : {}),
            role,
            status: "done",
            startedAt: updatedState.startedAt,
            updatedAt: updatedState.updatedAt,
            ...(updatedState.parentSessionId !== undefined
              ? { parentSessionId: updatedState.parentSessionId }
              : {}),
            ...(updatedState.coordinatorSessionId !== undefined
              ? { coordinatorSessionId: updatedState.coordinatorSessionId }
              : {}),
            ...(updatedState.targetSessionId !== undefined
              ? { targetSessionId: updatedState.targetSessionId }
              : {}),
            forkCount: updatedState.forkCount,
            ...(updatedState.title !== undefined ? { title: updatedState.title } : {}),
            ...(updatedState.summary !== undefined ? { summary: updatedState.summary } : {}),
            ...(updatedState.ownership !== undefined ? { ownership: updatedState.ownership } : {}),
            ...(updatedState.policy !== undefined ? { policy: updatedState.policy } : {}),
            ...(updatedState.latestReport !== undefined
              ? { latestReport: updatedState.latestReport }
              : {}),
            ...(updatedState.ephemeral !== undefined ? { ephemeral: updatedState.ephemeral } : {}),
          };
          this.#dormant.set(updatedState.sessionId, persistedRecord);
          await this.#sessions.save(persistedRecord);
        }

        const ownership = updatedState.ownership;
        const worktreePath = ownership?.worktreePath;
        const shouldRemoveWorktree =
          (ephemeral || args.removeWorktree) && worktreePath !== undefined;
        if (shouldRemoveWorktree && ownership !== undefined && worktreePath !== undefined) {
          const project = this.#projects.getProject(projectId);
          if (project !== undefined) {
            await this.#worktrees.removeManagedWorktree({
              projectId,
              repoCwd: project.rootCwd,
              worktreePath,
              workspaceId: updatedState.workspaceId,
              ...(args.deleteBranch &&
              ownership.branch !== "HEAD" &&
              isWorkerNamespaceBranch(ownership.branch)
                ? { deleteBranch: ownership.branch }
                : {}),
              force: true,
            });
          }
        }
      }

      this.#broadcastSession(updatedState);
      return { session: updatedState };
    });
  }

  async submitWorkerReport(
    rawArgs: unknown,
    callerGrant?: CapabilityTokenGrant,
  ): Promise<{ report: WorkerReport }> {
    return this.#trackMutation(async () => {
      const args = WorkerReportArgsSchema.parse(rawArgs);
      const sessionId = callerGrant?.sessionId ?? args.sessionId;
      if (sessionId === undefined) {
        throw new SupaplaneError({
          code: "bad_request",
          message: "worker.report requires sessionId",
        });
      }
      const current = this.getSessionState(sessionId);
      if (current === undefined) {
        throw new SupaplaneError({
          code: "not_found",
          message: `Unknown session: ${sessionId}`,
        });
      }
      const projectId = current.projectId ?? callerGrant?.projectId;
      if (projectId === undefined) {
        throw new SupaplaneError({
          code: "bad_request",
          message: `Session ${sessionId} is not associated with a project`,
        });
      }
      const coordinatorSessionId =
        current.coordinatorSessionId ??
        callerGrant?.coordinatorSessionId ??
        this.#projects.getProject(projectId)?.coordinatorSessionId ??
        undefined;

      const report = WorkerReportSchema.parse({
        reportId: `rep_${randomBytes(REPORT_ID_BYTES).toString("base64url")}`,
        sessionId,
        projectId,
        ...(coordinatorSessionId !== undefined ? { coordinatorSessionId } : {}),
        kind: args.kind,
        summary: args.summary,
        ...(args.details !== undefined ? { details: args.details } : {}),
        commits: args.commits,
        changedFiles: args.changedFiles,
        findings: args.findings,
        verification: args.verification,
        createdAt: Date.now(),
      });

      const latestCommit = report.commits.at(-1);
      const updatedOwnership =
        current.ownership !== undefined && latestCommit !== undefined
          ? { ...current.ownership, lastCommit: latestCommit }
          : current.ownership;

      const patched = this.#agents.patchSessionState(sessionId, {
        latestReport: report,
        ...(updatedOwnership !== undefined ? { ownership: updatedOwnership } : {}),
      });
      if (patched !== undefined) {
        await this.#persistLiveSession(sessionId);
      } else {
        const dormant = this.#dormant.get(sessionId);
        if (dormant !== undefined) {
          const updatedRecord: PersistedSessionRecord = {
            ...dormant,
            latestReport: report,
            ...(updatedOwnership !== undefined ? { ownership: updatedOwnership } : {}),
            updatedAt: report.createdAt,
          };
          this.#dormant.set(sessionId, updatedRecord);
          await this.#sessions.save(updatedRecord);
          this.#broadcastSession(
            persistedRecordToSessionState(updatedRecord, { normalizeDormant: true }),
          );
        }
      }

      this.#broadcastReport(report);

      if (coordinatorSessionId !== undefined && coordinatorSessionId !== sessionId) {
        await this.#deliverReportToCoordinator(coordinatorSessionId, report);
      }

      return { report };
    });
  }

  async routeFeedback(rawArgs: unknown): Promise<{
    session: SessionState;
    delivered: "sent" | "steered" | "queued";
    queueDepth?: number;
    resumed: boolean;
  }> {
    return this.#trackMutation(async () => {
      const args = WorkerRouteFeedbackArgsSchema.parse(rawArgs);
      const { session, resumed } = await this.#ensureLiveSession(args.sessionId);
      const prompt = formatFeedbackPrompt({
        ...(args.feedback !== undefined ? { feedback: args.feedback } : {}),
        findings: args.findings,
        verification: args.verification,
        ...(args.sourceSessionId !== undefined ? { sourceSessionId: args.sourceSessionId } : {}),
      });
      const delivery = await this.#deliverPrompt(session, prompt, args.mode, [], resumed);
      return {
        session: this.#agents.getSession(session.sessionId) ?? session,
        ...delivery,
      };
    });
  }

  async spawnReviewer(
    rawArgs: unknown,
    grant?: CapabilityTokenGrant,
  ): Promise<{
    workspace: WorkspaceState;
    session: SessionState;
  }> {
    return this.#trackMutation(async () => {
      const args = ReviewerSpawnArgsSchema.parse(rawArgs);
      const target = this.getSessionState(args.targetSessionId);
      if (target === undefined) {
        throw new SupaplaneError({
          code: "not_found",
          message: `Unknown target session: ${args.targetSessionId}`,
        });
      }
      const projectId = args.projectId ?? target.projectId;
      if (projectId === undefined) {
        throw new SupaplaneError({
          code: "bad_request",
          message: `Target session ${args.targetSessionId} has no projectId`,
        });
      }
      const project = this.#projects.getProject(projectId);
      if (project === undefined) {
        throw new SupaplaneError({
          code: "not_found",
          message: `Unknown project: ${projectId}`,
        });
      }

      const reviewCoordinatorId =
        args.coordinatorSessionId ??
        target.coordinatorSessionId ??
        project.coordinatorSessionId ??
        undefined;
      const reviewCoordinator =
        reviewCoordinatorId !== undefined ? this.getSessionState(reviewCoordinatorId) : undefined;
      this.#assertSpawnPolicy(reviewCoordinator, args.providerId, args.modeId, grant);

      const targetWorkspace = this.#projects.get(target.workspaceId);
      const targetCwd = target.ownership?.worktreePath ?? targetWorkspace?.cwd ?? project.rootCwd;
      const commitRef =
        args.commitRef ??
        target.ownership?.lastCommit ??
        (await this.#worktrees.revParseHead(targetCwd));

      const slug = `review-${randomBytes(SLUG_BYTES).toString("hex")}`;
      const snapshot = await this.#worktrees.createDetachedSnapshotWorktree({
        projectId,
        repoCwd: project.rootCwd,
        slug,
        commitRef,
        parentWorkspaceId: target.workspaceId,
      });

      const coordinatorSessionId = reviewCoordinatorId;
      const sessionId = newSessionId();
      const reviewerGrant = this.#tokens.issue({
        sessionId,
        projectId,
        role: "reviewer",
        ...(coordinatorSessionId !== undefined ? { coordinatorSessionId } : {}),
      });

      const contextPreamble = await this.#contextPreamble(projectId);
      let session: SessionState | undefined;
      try {
        session = await this.#agents.startSession({
          sessionId,
          workspaceId: snapshot.workspace.workspaceId,
          projectId,
          cwd: snapshot.worktreePath,
          providerId: args.providerId,
          ...(args.modelId !== undefined ? { modelId: args.modelId } : {}),
          ...(args.modeId !== undefined ? { modeId: args.modeId } : {}),
          role: "reviewer",
          ephemeral: true,
          ...(coordinatorSessionId !== undefined
            ? { parentSessionId: coordinatorSessionId, coordinatorSessionId }
            : {}),
          targetSessionId: target.sessionId,
          title: args.title ?? `Review ${target.ownership?.branch ?? target.sessionId}`,
          ownership: {
            branch: "HEAD",
            baseRef: snapshot.commitSha,
            worktreePath: snapshot.worktreePath,
            lastCommit: snapshot.commitSha,
          },
          policy: defaultPolicyForRole("reviewer"),
          env: this.#sessionEnv(reviewerGrant),
          coordinationTools: this.#makeToolBridge(reviewerGrant),
          ...(contextPreamble ? { contextPreamble } : {}),
          ...(args.prompt !== undefined ? { initialPrompt: args.prompt } : {}),
        });
        await this.#persistLiveSession(session.sessionId);
        this.#broadcastWorkspace(snapshot.workspace);
        this.#broadcastSession(session);
        return { workspace: snapshot.workspace, session };
      } catch (err) {
        if (session !== undefined) {
          await this.#agents.disposeSession(sessionId).catch(() => undefined);
        }
        this.#tokens.revokeBySession(sessionId);
        await this.#worktrees
          .removeManagedWorktree({
            projectId,
            repoCwd: project.rootCwd,
            worktreePath: snapshot.worktreePath,
            workspaceId: snapshot.workspace.workspaceId,
            force: true,
          })
          .catch((rollbackErr: unknown) => {
            this.#logger.warn(
              { err: rollbackErr, worktreePath: snapshot.worktreePath },
              "failed to roll back reviewer snapshot after session start failure",
            );
          });
        throw err;
      }
    });
  }

  /** Dispatch a coordination RPC authenticated by an ephemeral per-session capability token. */
  async handleAuthorizedRpc(token: string, rpc: string, rawArgs: unknown): Promise<unknown> {
    const grant = this.#tokens.verify(token);
    if (grant === undefined) {
      throw new SupaplaneError({
        code: "unauthorized",
        message: "Invalid or revoked session capability token",
      });
    }
    if (CONTEXT_RPC_SET.has(rpc)) {
      return this.#dispatchContext(grant, rpc as ContextRpcName, rawArgs);
    }
    if (!isCoordinationRpc(rpc)) {
      throw new SupaplaneError({
        code: "not_found",
        message: `Unknown coordination rpc: ${rpc}`,
      });
    }
    assertCapabilityAllowed(grant, rpc, rawArgs);
    if (grant.role === "coordinator") {
      if (rpc === "project.list") {
        return {
          projects: this.listProjects().projects.filter(
            (project) => project.projectId === grant.projectId,
          ),
        };
      }
      this.#assertCoordinatorOwnsTarget(grant, rpc, rawArgs);
    }
    const args = this.#scopeArgsForGrant(grant, rpc, rawArgs);
    return this.#dispatchRpc(rpc, args, grant);
  }

  /**
   * A coordinator token may only act on workers and reviewers it supervises in
   * its own project. Unknown or unowned targets are rejected.
   */
  #assertCoordinatorOwnsTarget(
    grant: CapabilityTokenGrant,
    rpc: CoordinationRpcName,
    rawArgs: unknown,
  ): void {
    const field = COORDINATOR_TARGET_FIELD[rpc];
    if (field === undefined) return;
    const record =
      typeof rawArgs === "object" && rawArgs !== null ? (rawArgs as Record<string, unknown>) : {};
    const targetId = record[field];
    const target = typeof targetId === "string" ? this.getSessionState(targetId) : undefined;
    if (
      target === undefined ||
      target.projectId !== grant.projectId ||
      (target.role !== "worker" && target.role !== "reviewer") ||
      target.coordinatorSessionId !== grant.sessionId
    ) {
      throw new SupaplaneError({
        code: "forbidden",
        message: `Coordinator ${grant.sessionId} does not supervise session ${String(targetId)}`,
      });
    }
  }

  /** Enforce the coordinator's provider allowlist and keep permission modes user-chosen. */
  #assertSpawnPolicy(
    coordinator: SessionState | undefined,
    providerId: string,
    modeId: string | undefined,
    grant: CapabilityTokenGrant | undefined,
  ): void {
    const allowed = coordinator?.policy?.allowedProviders;
    if (allowed !== undefined && !allowed.includes(providerId)) {
      throw new SupaplaneError({
        code: "forbidden",
        message: `Provider ${providerId} is not allowed by project coordinator policy`,
      });
    }
    assertNoAgentChosenMode(grant, modeId);
  }

  /** Dispatch a JSON-RPC 2.0 MCP request authenticated by a session capability token. */
  async handleAuthorizedMcp(
    token: string,
    payload: unknown,
  ): Promise<{ jsonrpc: "2.0"; id: string | number | null; result?: unknown; error?: unknown }> {
    const grant = this.#tokens.verify(token);
    if (grant === undefined) {
      throw new SupaplaneError({
        code: "unauthorized",
        message: "Invalid or revoked session capability token",
      });
    }
    const body =
      typeof payload === "object" && payload !== null ? (payload as Record<string, unknown>) : {};
    const id = typeof body.id === "string" || typeof body.id === "number" ? body.id : null;
    const method = typeof body.method === "string" ? body.method : "";
    const params =
      typeof body.params === "object" && body.params !== null
        ? (body.params as Record<string, unknown>)
        : {};

    if (method === "initialize") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2025-03-26",
          capabilities: { tools: {} },
          serverInfo: { name: "supaplane-coordination", version: "1.0.0" },
        },
      };
    }

    if (method === "tools/list") {
      const tools = [
        ...allowedRpcsForRole(grant.role).map((rpc) => ({
          name: RPC_TO_MCP_TOOL[rpc].name,
          description: RPC_TO_MCP_TOOL[rpc].description,
          inputSchema: { type: "object", properties: {} },
        })),
        ...(this.#contexts
          ? allowedContextRpcsForRole(grant.role).map((rpc) => ({
              name: CONTEXT_RPC_TO_MCP_TOOL[rpc].name,
              description: CONTEXT_RPC_TO_MCP_TOOL[rpc].description,
              inputSchema: { type: "object", properties: {} },
            }))
          : []),
      ];
      return { jsonrpc: "2.0", id, result: { tools } };
    }

    if (method === "tools/call") {
      const name = typeof params.name === "string" ? params.name : "";
      const rpc = MCP_TOOL_TO_RPC[name];
      if (rpc === undefined) {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: `Unknown tool: ${name}` },
        };
      }
      try {
        const result = await this.handleAuthorizedRpc(token, rpc, params.arguments ?? {});
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(result) }],
          },
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [{ type: "text", text: message }],
          },
        };
      }
    }

    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Unsupported MCP method: ${method}` },
    };
  }

  /** Deterministic teardown invoked by `DaemonHandle.stop()`. */
  async dispose(): Promise<void> {
    this.#disposed = true;
    this.#fallbackQueue.clear();
    this.#tokens.revokeAll();
    while (this.#inFlight.size > 0) {
      await Promise.allSettled([...this.#inFlight]);
    }
    await this.#sessions.flush();
  }

  async #dispatchRpc(
    rpc: CoordinationRpcName,
    args: unknown,
    grant?: CapabilityTokenGrant,
  ): Promise<unknown> {
    switch (rpc) {
      case "project.list":
        return this.listProjects();
      case "coordinator.ensure":
        return this.ensureCoordinator(args);
      case "worker.spawn":
        return this.spawnWorker(args, grant);
      case "worker.list":
        return this.listWorkers(args);
      case "worker.message":
        return this.messageWorker(args);
      case "worker.interrupt":
        return this.interruptWorker(args);
      case "worker.stop":
        return this.stopWorker(args, grant);
      case "worker.report":
        return this.submitWorkerReport(args, grant);
      case "worker.routeFeedback":
        return this.routeFeedback(args);
      case "reviewer.spawn":
        return this.spawnReviewer(args, grant);
      default: {
        const unexpected: never = rpc;
        return unexpected;
      }
    }
  }

  #scopeArgsForGrant(
    grant: CapabilityTokenGrant,
    rpc: CoordinationRpcName,
    rawArgs: unknown,
  ): unknown {
    const obj =
      typeof rawArgs === "object" && rawArgs !== null
        ? { ...(rawArgs as Record<string, unknown>) }
        : {};
    if (grant.role === "coordinator") {
      if (
        (rpc === "worker.spawn" || rpc === "worker.list" || rpc === "reviewer.spawn") &&
        obj.projectId === undefined
      ) {
        obj.projectId = grant.projectId;
      }
      if (
        (rpc === "worker.spawn" || rpc === "reviewer.spawn") &&
        obj.coordinatorSessionId === undefined
      ) {
        obj.coordinatorSessionId = grant.sessionId;
      }
      return obj;
    }
    if ((grant.role === "worker" || grant.role === "reviewer") && rpc === "worker.report") {
      obj.sessionId = grant.sessionId;
      return obj;
    }
    return obj;
  }

  async #dispatchContext(
    grant: CapabilityTokenGrant,
    rpc: ContextRpcName,
    rawArgs: unknown,
  ): Promise<unknown> {
    return this.#trackMutation(async () => {
      if (!this.#contexts) {
        throw new SupaplaneError({
          code: "not_found",
          message: "Project context is not enabled on this daemon",
        });
      }
      const args = this.#scopeContextArgs(grant, rpc, rawArgs);
      assertContextRpcAllowed(grant, rpc, args);
      const result = await this.#contexts.request(rpc, args);
      if (rpc === "context.create" || rpc === "context.update" || rpc === "context.delete") {
        const mutation = result as { projectId: string; change: ContextChange };
        this.#broadcastContextChanged(mutation.projectId, mutation.change);
      }
      return result;
    });
  }

  #scopeContextArgs(grant: CapabilityTokenGrant, rpc: ContextRpcName, rawArgs: unknown): unknown {
    const obj =
      rawArgs === undefined
        ? {}
        : typeof rawArgs === "object" && rawArgs !== null && !Array.isArray(rawArgs)
          ? { ...(rawArgs as Record<string, unknown>) }
          : null;
    if (obj === null) return rawArgs;
    if (obj.projectId === undefined) obj.projectId = grant.projectId;
    if (rpc === "context.create" || rpc === "context.update" || rpc === "context.delete") {
      obj.sessionId = grant.sessionId;
    }
    return obj;
  }

  #broadcastContextChanged(projectId: string, change: ContextChange): void {
    if (this.#disposed) return;
    this.#broadcast({ kind: "context_changed", change }, contextEventTopics(projectId));
  }

  #makeToolBridge(grant: CapabilityTokenGrant): CoordinationToolBridge {
    return {
      role: grant.role,
      allowedRpcs: [...allowedRpcsForRole(grant.role), ...allowedContextRpcsForRole(grant.role)],
      invoke: (rpc, args) => this.handleAuthorizedRpc(grant.token, rpc, args),
    };
  }

  async #contextPreamble(projectId: string): Promise<string | undefined> {
    if (!this.#contexts) return undefined;
    try {
      const boot = await this.#contexts.boot(projectId);
      return boot.preamble.trim().length > 0 ? boot.preamble : undefined;
    } catch (err) {
      this.#logger.warn({ err, projectId }, "failed to build project context preamble");
      return undefined;
    }
  }

  #sessionEnv(grant: CapabilityTokenGrant): Record<string, string> {
    return {
      SUPAPLANE_SESSION_ID: grant.sessionId,
      SUPAPLANE_PROJECT_ID: grant.projectId,
      SUPAPLANE_SESSION_ROLE: grant.role,
      SUPAPLANE_CAPABILITY_TOKEN: grant.token,
      ...(this.#baseUrl !== undefined
        ? {
            SUPAPLANE_COORDINATION_URL: `${this.#baseUrl}/api/coordination/rpc`,
            SUPAPLANE_MCP_URL: `${this.#baseUrl}/api/coordination/mcp`,
          }
        : {}),
    };
  }

  async #ensureLiveSession(
    sessionId: string,
  ): Promise<{ session: SessionState; resumed: boolean }> {
    const live = this.#agents.getSession(sessionId);
    if (live !== undefined) {
      return { session: live, resumed: false };
    }
    const dormant =
      this.#dormant.get(sessionId) ?? (await this.#sessions.findBySessionId(sessionId));
    if (dormant === null) {
      throw new SupaplaneError({
        code: "not_found",
        message: `Unknown session: ${sessionId}`,
      });
    }
    const resumed = await this.#resumeDormant(dormant);
    return { session: resumed, resumed: true };
  }

  #validateDormantRecord(record: PersistedSessionRecord): {
    policy: SessionPolicy;
    cwd: string;
    role: SessionRole;
    handle: NonNullable<PersistedSessionRecord["handle"]>;
  } {
    const invalid = (reason: string): SupaplaneError =>
      new SupaplaneError({
        code: "conflict",
        message: `Refusing to resume invalid persisted session ${record.sessionId}: ${reason}`,
      });
    const project = this.#projects.getProject(record.projectId);
    if (project === undefined) throw invalid("unknown project");

    // Re-derive role from topology, not from the role claimed by the sidecar.
    // A coordinator record is valid only for the coordinator named by its project;
    // reviewers are identifiable by their required review target.
    const role: SessionRole =
      project.coordinatorSessionId === record.sessionId
        ? "coordinator"
        : typeof record.targetSessionId === "string"
          ? "reviewer"
          : "worker";
    if (record.role !== role) throw invalid(`role does not match project topology (${role})`);
    if (role === "reviewer" && record.ephemeral !== true) {
      throw invalid("reviewer record is not ephemeral");
    }
    if (role !== "reviewer" && record.targetSessionId != null) {
      throw invalid("unexpected review target");
    }

    if (!isAbsolute(record.cwd)) throw invalid("cwd must be absolute");
    const cwd = resolve(record.cwd);
    if (cwd !== record.cwd) throw invalid("cwd must be normalized");
    const workspace = this.#projects.get(record.workspaceId);
    if (
      workspace === undefined ||
      workspace.projectId !== record.projectId ||
      resolve(workspace.cwd) !== cwd
    ) {
      throw invalid("workspace is not bound to this project and cwd");
    }
    if (role === "coordinator") {
      const expected = resolve(
        this.#supaplaneHome,
        "projects",
        record.projectId,
        "coordinator-cwd",
      );
      if (cwd !== expected) throw invalid("coordinator cwd is not the project coordinator-cwd");
    } else if (role === "worker" || role === "reviewer") {
      const root = this.#worktrees.managedRootForProject(record.projectId);
      const inside = (path: string): boolean => {
        const rel = relative(root, path);
        return rel.length > 0 && !rel.startsWith("..") && !isAbsolute(rel);
      };
      if (!inside(cwd)) throw invalid("cwd is outside the project managed-worktree root");
      if (record.ownership === undefined) throw invalid("ownership metadata is missing");
      if (
        !isAbsolute(record.ownership.worktreePath) ||
        resolve(record.ownership.worktreePath) !== cwd ||
        !inside(resolve(record.ownership.worktreePath))
      ) {
        throw invalid("ownership worktreePath does not match the managed cwd");
      }
    }
    if (record.handle === undefined) {
      throw new SupaplaneError({
        code: "conflict",
        message: `Session ${record.sessionId} has no persisted handle to resume`,
      });
    }
    if (record.handle.provider !== record.providerId) {
      throw invalid("handle provider does not match record provider");
    }
    const handleCwd = record.handle.metadata?.cwd;
    if (
      typeof handleCwd !== "string" ||
      !isAbsolute(handleCwd) ||
      resolve(handleCwd) !== handleCwd ||
      handleCwd !== cwd
    ) {
      throw invalid("handle cwd does not exactly match the managed cwd");
    }

    const policy = defaultPolicyForRole(role);
    if (role === "coordinator" && record.policy !== undefined) {
      const persisted = SessionPolicySchema.safeParse(record.policy);
      if (!persisted.success) throw invalid("invalid coordinator policy");
      // Resume only non-executable coordinator controls. Every security-sensitive
      // execution field comes from the role default, never from the sidecar.
      if (persisted.data.maxConcurrentWorkers !== undefined) {
        policy.maxConcurrentWorkers = persisted.data.maxConcurrentWorkers;
      }
      if (persisted.data.allowedProviders !== undefined) {
        policy.allowedProviders = [...persisted.data.allowedProviders];
      }
    }
    return { policy, cwd, role, handle: record.handle };
  }

  async #resumeDormant(record: PersistedSessionRecord): Promise<SessionState> {
    const inFlight = this.#resumes.get(record.sessionId);
    if (inFlight !== undefined) return inFlight;
    let task: Promise<SessionState>;
    task = this.#resumeDormantOnce(record).finally(() => {
      if (this.#resumes.get(record.sessionId) === task) {
        this.#resumes.delete(record.sessionId);
      }
    });
    this.#resumes.set(record.sessionId, task);
    return task;
  }

  async #resumeDormantOnce(record: PersistedSessionRecord): Promise<SessionState> {
    if (this.#stopped.has(record.sessionId)) {
      throw new SupaplaneError({ code: "conflict", message: "Session was stopped." });
    }
    // Validate every persisted field before minting a capability token.
    const { policy, cwd, role, handle } = this.#validateDormantRecord(record);
    const grant = this.#tokens.issue({
      sessionId: record.sessionId,
      projectId: record.projectId,
      role,
      ...(record.coordinatorSessionId !== undefined && record.coordinatorSessionId !== null
        ? { coordinatorSessionId: record.coordinatorSessionId }
        : {}),
    });

    const contextPreamble = await this.#contextPreamble(record.projectId);
    let session: SessionState;
    try {
      session = await this.#agents.resumeSession({
        sessionId: record.sessionId,
        workspaceId: record.workspaceId,
        projectId: record.projectId,
        cwd,
        handle,
        role,
        ...(record.parentSessionId !== undefined
          ? { parentSessionId: record.parentSessionId }
          : {}),
        ...(record.coordinatorSessionId !== undefined
          ? { coordinatorSessionId: record.coordinatorSessionId }
          : {}),
        ...(record.targetSessionId !== undefined
          ? { targetSessionId: record.targetSessionId }
          : {}),
        ...(record.title !== undefined ? { title: record.title } : {}),
        ...(record.summary !== undefined ? { summary: record.summary } : {}),
        ...(record.ownership !== undefined ? { ownership: record.ownership } : {}),
        policy,
        ...(record.latestReport !== undefined ? { latestReport: record.latestReport } : {}),
        ...(record.ephemeral !== undefined ? { ephemeral: record.ephemeral } : {}),
        env: this.#sessionEnv(grant),
        coordinationTools: this.#makeToolBridge(grant),
        ...(contextPreamble ? { contextPreamble } : {}),
        overrides: {
          ...(record.modelId !== undefined ? { modelId: record.modelId } : {}),
          ...(record.modeId !== undefined ? { modeId: record.modeId } : {}),
        },
      });
    } catch (err) {
      this.#tokens.revokeBySession(record.sessionId);
      throw err;
    }
    if (this.#stopped.has(record.sessionId) || this.#disposed) {
      this.#tokens.revokeBySession(record.sessionId);
      await this.#agents.disposeSession(record.sessionId).catch(() => undefined);
      throw new SupaplaneError({ code: "conflict", message: "Session was stopped." });
    }
    this.#dormant.delete(record.sessionId);
    await this.#persistLiveSession(session.sessionId);
    this.#broadcastSession(session);
    return session;
  }

  async #deliverPrompt(
    session: SessionState,
    prompt: string,
    mode: "auto" | "send" | "steer",
    attachments: unknown[],
    resumed: boolean,
  ): Promise<MessageDeliveryResult> {
    const previous = this.#deliveries.get(session.sessionId) ?? Promise.resolve();
    const run = previous
      .catch(() => undefined)
      .then(async (): Promise<MessageDeliveryResult> => {
        if (this.#stopped.has(session.sessionId) || this.#disposed) {
          throw new SupaplaneError({ code: "conflict", message: "Session was stopped." });
        }
        const current = this.getSessionState(session.sessionId) ?? session;
        return this.#deliverPromptNow(current, prompt, mode, attachments, resumed);
      });
    const tail = run.then(
      () => undefined,
      () => undefined,
    );
    this.#deliveries.set(session.sessionId, tail);
    try {
      return await run;
    } finally {
      if (this.#deliveries.get(session.sessionId) === tail) {
        this.#deliveries.delete(session.sessionId);
      }
    }
  }

  async #deliverPromptNow(
    session: SessionState,
    prompt: string,
    mode: "auto" | "send" | "steer",
    attachments: unknown[],
    resumed: boolean,
  ): Promise<MessageDeliveryResult> {
    if (session.status === "running") {
      if ((mode === "steer" || mode === "auto") && session.canSteer === true) {
        await this.#agents.steer(session.sessionId, prompt);
        return { delivered: "steered", resumed };
      }
      const queue = this.#fallbackQueue.get(session.sessionId) ?? [];
      queue.push(prompt);
      this.#fallbackQueue.set(session.sessionId, queue);
      const live = this.#agents.getSession(session.sessionId);
      if (live !== undefined && live.status !== "running" && live.status !== "waiting") {
        this.#scheduleFallbackDrain(session.sessionId);
      }
      return { delivered: "queued", queueDepth: queue.length, resumed };
    }
    await this.#agents.send(session.sessionId, prompt, attachments);
    return { delivered: "sent", resumed };
  }

  #scheduleFallbackDrain(sessionId: string): void {
    let task: Promise<void>;
    task = this.#drainFallbackQueue(sessionId)
      .catch((err: unknown) => {
        this.#logger.warn({ err, sessionId }, "failed to drain queued steering message");
      })
      .finally(() => {
        this.#inFlight.delete(task);
      });
    this.#inFlight.add(task);
  }

  async #drainFallbackQueue(sessionId: string): Promise<void> {
    if (this.#disposed || this.#draining.has(sessionId)) return;
    this.#draining.add(sessionId);
    try {
      for (;;) {
        if (this.#disposed) return;
        const live = this.#agents.getSession(sessionId);
        if (live === undefined) return;
        if (live.status === "running" || live.status === "waiting") return;
        const queue = this.#fallbackQueue.get(sessionId);
        if (queue === undefined || queue.length === 0) {
          if (queue !== undefined) this.#fallbackQueue.delete(sessionId);
          return;
        }
        const nextPrompt = queue.shift();
        if (nextPrompt === undefined) return;
        if (queue.length === 0) this.#fallbackQueue.delete(sessionId);
        await this.#agents.send(sessionId, nextPrompt).catch((err: unknown) => {
          this.#logger.warn({ err, sessionId }, "failed to drain queued steering message");
        });
      }
    } finally {
      this.#draining.delete(sessionId);
    }
  }

  async #deliverReportToCoordinator(
    coordinatorSessionId: string,
    report: WorkerReport,
  ): Promise<void> {
    if (this.#disposed) return;
    let coordinator: SessionState;
    let resumed = false;
    try {
      const ensured = await this.#ensureLiveSession(coordinatorSessionId);
      coordinator = ensured.session;
      resumed = ensured.resumed;
    } catch (err) {
      this.#logger.warn(
        { err, coordinatorSessionId, reportId: report.reportId },
        "failed to resume dormant coordinator for report delivery",
      );
      return;
    }
    if (this.#disposed) return;
    const digest = formatCompactReportDigest(report);
    const task = this.#deliverPrompt(coordinator, digest, "auto", [], resumed)
      .then(() => undefined)
      .catch((err: unknown) => {
        this.#logger.warn(
          { err, coordinatorSessionId, reportId: report.reportId },
          "failed to deliver worker report to coordinator",
        );
      })
      .finally(() => {
        this.#inFlight.delete(task);
      });
    this.#inFlight.add(task);
    await task;
  }

  #onSessionStatusChange(sessionId: string, next: SessionStatus): void {
    if (this.#disposed) return;
    const persistTask = this.#persistLiveSession(sessionId)
      .catch(() => undefined)
      .finally(() => {
        this.#inFlight.delete(persistTask);
      });
    this.#inFlight.add(persistTask);

    if (next === "idle" && (this.#fallbackQueue.get(sessionId)?.length ?? 0) > 0) {
      this.#scheduleFallbackDrain(sessionId);
    }
  }

  async #persistLiveSession(sessionId: string): Promise<void> {
    const managed = this.#agents.getManagedHandle(sessionId);
    if (managed === undefined) return;
    const projectId =
      managed.state.projectId ?? this.#projects.get(managed.state.workspaceId)?.projectId;
    if (projectId === undefined) return;
    const role: SessionRole = managed.state.role ?? "standalone";
    const record: PersistedSessionRecord = {
      version: 1,
      sessionId: managed.state.sessionId,
      projectId,
      workspaceId: managed.state.workspaceId,
      cwd: managed.cwd,
      providerId: managed.state.providerId,
      ...(managed.state.modelId !== undefined ? { modelId: managed.state.modelId } : {}),
      ...(managed.state.modeId !== undefined ? { modeId: managed.state.modeId } : {}),
      role,
      status: managed.state.status,
      startedAt: managed.state.startedAt,
      updatedAt: managed.state.updatedAt,
      ...(managed.state.parentSessionId !== undefined
        ? { parentSessionId: managed.state.parentSessionId }
        : {}),
      ...(managed.state.coordinatorSessionId !== undefined
        ? { coordinatorSessionId: managed.state.coordinatorSessionId }
        : {}),
      ...(managed.state.targetSessionId !== undefined
        ? { targetSessionId: managed.state.targetSessionId }
        : {}),
      forkCount: managed.state.forkCount,
      ...(managed.state.title !== undefined ? { title: managed.state.title } : {}),
      ...(managed.state.summary !== undefined ? { summary: managed.state.summary } : {}),
      ...(managed.state.ownership !== undefined ? { ownership: managed.state.ownership } : {}),
      ...(managed.state.policy !== undefined ? { policy: managed.state.policy } : {}),
      ...(managed.state.latestReport !== undefined
        ? { latestReport: managed.state.latestReport }
        : {}),
      ...(managed.state.ephemeral !== undefined ? { ephemeral: managed.state.ephemeral } : {}),
      handle: managed.handle,
    };
    await this.#sessions.save(record);
  }

  #resolveOrOpenProject(
    projectId: string | undefined,
    rootCwd: string | undefined,
  ): { project: ProjectState } {
    if (projectId !== undefined) {
      const found = this.#projects.getProject(projectId);
      if (found === undefined) {
        throw new SupaplaneError({ code: "not_found", message: `Unknown project: ${projectId}` });
      }
      return { project: found };
    }
    if (rootCwd !== undefined) {
      const opened = this.#projects.openProject(rootCwd);
      return { project: opened.project };
    }
    throw new SupaplaneError({
      code: "bad_request",
      message: "Either projectId or rootCwd is required",
    });
  }

  #resolveCoordinatorContext(
    projectId: string | undefined,
    coordinatorSessionId: string | undefined,
  ): { project: ProjectState; coordinator: SessionState | undefined } {
    let coordinator: SessionState | undefined;
    if (coordinatorSessionId !== undefined) {
      coordinator = this.getSessionState(coordinatorSessionId);
      if (coordinator === undefined) {
        throw new SupaplaneError({
          code: "not_found",
          message: `Unknown coordinator session: ${coordinatorSessionId}`,
        });
      }
      if (coordinator.role !== "coordinator") {
        throw new SupaplaneError({
          code: "forbidden",
          message: `Session ${coordinatorSessionId} is not a coordinator`,
        });
      }
    }
    const resolvedProjectId = projectId ?? coordinator?.projectId;
    if (resolvedProjectId === undefined) {
      throw new SupaplaneError({
        code: "bad_request",
        message: "Unable to resolve project for worker spawn",
      });
    }
    const project = this.#projects.getProject(resolvedProjectId);
    if (project === undefined) {
      throw new SupaplaneError({
        code: "not_found",
        message: `Unknown project: ${resolvedProjectId}`,
      });
    }
    if (coordinator === undefined && project.coordinatorSessionId) {
      coordinator = this.getSessionState(project.coordinatorSessionId);
    }
    return { project, coordinator };
  }

  #requireWorkspace(workspaceId: string): WorkspaceState {
    const workspace = this.#projects.get(workspaceId);
    if (workspace === undefined) {
      throw new SupaplaneError({ code: "not_found", message: `Unknown workspace: ${workspaceId}` });
    }
    return workspace;
  }

  #broadcastProject(project: ProjectState): void {
    this.#broadcast({ kind: "project_state", project }, [
      "projects",
      `project:${project.projectId}`,
    ]);
  }

  #broadcastWorkspace(workspace: WorkspaceState): void {
    this.#broadcast({ kind: "workspace_state", workspace }, [
      "workspaces",
      `workspace:${workspace.workspaceId}`,
      ...(workspace.projectId !== undefined ? [`project:${workspace.projectId}`] : []),
    ]);
  }

  #broadcastSession(session: SessionState): void {
    this.#broadcast({ kind: "session_state", session }, [
      "sessions",
      `session:${session.sessionId}`,
      `workspace:${session.workspaceId}`,
      ...(session.projectId !== undefined ? [`project:${session.projectId}`] : []),
    ]);
  }

  #broadcastReport(report: WorkerReport): void {
    this.#broadcast({ kind: "worker_report", report }, [
      "reports",
      `session:${report.sessionId}`,
      `project:${report.projectId}`,
      ...(report.coordinatorSessionId !== undefined
        ? [`session:${report.coordinatorSessionId}`]
        : []),
    ]);
  }
}

function isCoordinationRpc(value: string): value is CoordinationRpcName {
  return (COORDINATION_RPCS as readonly string[]).includes(value);
}

function newSessionId(): string {
  return `ses_${randomBytes(SESSION_ID_BYTES).toString("base64url")}`;
}

/** Format a compact structured worker report digest bounded to <= 1024 UTF-8 bytes. */
export function formatCompactReportDigest(report: WorkerReport): string {
  const metaParts: string[] = [];
  if (report.commits.length > 0) metaParts.push(`commits=${report.commits.length}`);
  if (report.changedFiles.length > 0) metaParts.push(`files=${report.changedFiles.length}`);
  if (report.findings.length > 0) {
    const blockers = report.findings.filter((f) => f.severity === "blocker").length;
    metaParts.push(`findings=${report.findings.length}(blockers=${blockers})`);
  }
  if (report.verification.length > 0) {
    const failed = report.verification.filter((v) => !v.ok).length;
    metaParts.push(`checks=${report.verification.length}(failed=${failed})`);
  }
  const meta = metaParts.length > 0 ? ` [${metaParts.join(", ")}]` : "";
  const prefix = `[worker_report:${report.kind}] ${report.sessionId}${meta}: `;
  return truncateUtf8(`${prefix}${report.summary}`, WORKER_REPORT_SUMMARY_MAX_BYTES);
}

function formatFeedbackPrompt(args: {
  feedback?: string;
  findings: readonly ReviewFinding[];
  verification: readonly WorkerVerification[];
  sourceSessionId?: string;
}): string {
  const sections: string[] = [];
  const header =
    args.sourceSessionId !== undefined
      ? `Follow-up feedback routed from ${args.sourceSessionId}:`
      : "Follow-up feedback from coordinator:";
  sections.push(header);
  if (args.feedback !== undefined && args.feedback.length > 0) {
    sections.push(args.feedback);
  }
  if (args.findings.length > 0) {
    const lines = args.findings.map((finding) => {
      const loc =
        finding.file !== undefined
          ? ` (${finding.file}${finding.line !== undefined ? `:${finding.line}` : ""})`
          : "";
      return `- [${finding.severity}] ${finding.title}${loc}: ${finding.details}`;
    });
    sections.push(`Review findings:\n${lines.join("\n")}`);
  }
  if (args.verification.length > 0) {
    const lines = args.verification.map(
      (check) =>
        `- [${check.ok ? "pass" : "fail"}] ${check.command}${check.summary ? `: ${check.summary}` : ""}`,
    );
    sections.push(`Verification results:\n${lines.join("\n")}`);
  }
  return sections.join("\n\n");
}

function truncateUtf8(input: string, maxBytes: number): string {
  const encoder = new TextEncoder();
  if (encoder.encode(input).length <= maxBytes) return input;
  const suffix = "…";
  const suffixBytes = encoder.encode(suffix).length;
  let result = "";
  let used = 0;
  for (const ch of input) {
    const len = encoder.encode(ch).length;
    if (used + len + suffixBytes > maxBytes) break;
    result += ch;
    used += len;
  }
  return result + suffix;
}
