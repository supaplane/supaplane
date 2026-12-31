import { z, ZodError } from "zod";
import type { Logger } from "pino";
import {
  MediaReadSchema,
  SupaplaneError,
  type RpcRequest,
  type RpcResponse,
  type ServerEvent,
  type ContextChange,
  WorkspaceChangesArgsSchema,
} from "@echohello/protocol";
import { inspectChanges } from "./inspect-changes.js";
import { contextEventTopics } from "@echohello/protocol";

import type { AgentManager } from "./agent/agent-manager.js";
import type { CoordinationService } from "./coordination-service.js";
import type { ProjectContextStore } from "./project-context-store.js";
import type { ProjectRegistry } from "./project-registry.js";
import type { SessionMetadataStore } from "./session-metadata.js";
import type { TaskScheduler } from "./task-scheduler.js";
import type { TranscriptHistory } from "./transcript-history.js";
import type { WorktreeService } from "./worktree-service.js";

export interface RpcRouterOptions {
  metadata?: SessionMetadataStore;
  history?: TranscriptHistory;
  tasks?: TaskScheduler;
  workspaces: ProjectRegistry;
  agents: AgentManager;
  worktrees: WorktreeService;
  coordination?: CoordinationService;
  contextStore?: ProjectContextStore;
  broadcast?: (event: ServerEvent, topics?: readonly string[]) => void;
  logger: Logger;
}

const ProviderArgsSchema = z.object({ providerId: z.string().min(1) });
const WorkspaceArgsSchema = z.object({ workspaceId: z.string().min(1) });
const SessionListArgsSchema = z.object({
  includeVisuals: z.boolean().optional(),
  workspaceId: z.string().optional(),
});

/**
 * Answers one-shot client RPCs (`SupaplaneClient.rpc()`).
 * Unknown RPCs get an `ok: false` response, never silence.
 */
export class RpcRouter {
  readonly #metadata: SessionMetadataStore | undefined;
  readonly #history: TranscriptHistory | undefined;
  readonly #tasks: TaskScheduler | undefined;
  readonly #workspaces: ProjectRegistry;
  readonly #agents: AgentManager;
  readonly #worktrees: WorktreeService;
  readonly #coordination: CoordinationService | undefined;
  readonly #contextStore: ProjectContextStore | undefined;
  readonly #broadcast: ((event: ServerEvent, topics?: readonly string[]) => void) | undefined;
  readonly #logger: Logger;

  constructor(options: RpcRouterOptions) {
    this.#metadata = options.metadata;
    this.#history = options.history;
    this.#tasks = options.tasks;
    this.#workspaces = options.workspaces;
    this.#agents = options.agents;
    this.#worktrees = options.worktrees;
    this.#coordination = options.coordination;
    this.#contextStore = options.contextStore;
    this.#logger = options.logger.child({ module: "rpc-router" });
    this.#broadcast = options.broadcast;
  }

  #maybeBroadcastContextChanged(
    projectId: string | undefined,
    change: ContextChange | undefined,
  ): void {
    if (!projectId || !change || !this.#broadcast) return;
    this.#broadcast({ kind: "context_changed", change }, contextEventTopics(projectId));
  }

  async handle(req: RpcRequest): Promise<RpcResponse> {
    try {
      const result = await this.#route(req);
      return { kind: "rpc_response", rpc: req.rpc, requestId: req.requestId, ok: true, result };
    } catch (err) {
      const code =
        err instanceof SupaplaneError
          ? err.code
          : err instanceof ZodError
            ? "bad_request"
            : "internal";
      const message = err instanceof Error ? err.message : String(err);
      this.#logger.warn({ rpc: req.rpc, code, err: message }, "rpc failed");
      return {
        kind: "rpc_response",
        rpc: req.rpc,
        requestId: req.requestId,
        ok: false,
        error: {
          code,
          message,
          ...(err instanceof SupaplaneError && err.details !== undefined
            ? { details: err.details }
            : {}),
        },
      };
    }
  }

  async #route(req: RpcRequest): Promise<unknown> {
    switch (req.rpc) {
      case "session.metadata":
        if (!this.#metadata)
          throw new SupaplaneError({ code: "not_found", message: "Session metadata unavailable." });
        return this.#metadata.request(req.args);
      case "transcript.search":
        if (!this.#history)
          throw new SupaplaneError({
            code: "not_found",
            message: "Transcript search unavailable.",
          });
        return this.#history.request(req.args);
      case "task.schedule":
        if (!this.#tasks) {
          throw new SupaplaneError({
            code: "unauthorized",
            message:
              "Scheduling requires an authenticated daemon. Use the packaged desktop app or configure SUPAPLANE_AUTH_TOKEN.",
          });
        }
        return this.#tasks.request(req.args);
      case "media.read": {
        const { sessionId, id } = MediaReadSchema.parse(req.args);
        return this.#agents.mediaStore(sessionId).read(id);
      }
      case "provider.list":
        return { providers: this.#agents.providerIds() };
      case "provider.models":
        return { models: await this.#agents.listModels(this.#providerId(req)) };
      case "provider.modes":
        return { modes: await this.#agents.listModes(this.#providerId(req)) };
      case "provider.diagnostic":
        return this.#agents.getDiagnostic(this.#providerId(req));
      case "workspace.list":
        return { workspaces: this.#workspaces.list() };
      case "workspace.changes": {
        const args = WorkspaceChangesArgsSchema.safeParse(req.args);
        if (!args.success) {
          throw new SupaplaneError({
            code: "bad_request",
            message: "Invalid workspace changes request.",
          });
        }
        const workspace = this.#workspaces.get(args.data.workspaceId);
        if (!workspace) {
          throw new SupaplaneError({ code: "not_found", message: "Workspace not found." });
        }
        return inspectChanges(workspace.cwd, args.data.path);
      }
      case "worktree.list": {
        const args = WorkspaceArgsSchema.parse(req.args);
        return { worktrees: await this.#worktrees.listWorktrees(args.workspaceId) };
      }
      case "app.status": {
        return this.#agents.apps.status(req.args);
      }
      case "app.call":
        return this.#agents.apps.call(req.args);
      case "project.list":
        return this.#requireCoordination().listProjects();
      case "coordinator.ensure":
        return this.#requireCoordination().ensureCoordinator(req.args);
      case "worker.spawn":
        return this.#requireCoordination().spawnWorker(req.args);
      case "worker.list":
        return this.#requireCoordination().listWorkers(req.args);
      case "worker.message":
        return this.#requireCoordination().messageWorker(req.args);
      case "worker.interrupt":
        return this.#requireCoordination().interruptWorker(req.args);
      case "worker.stop":
        return this.#requireCoordination().stopWorker(req.args);
      case "worker.report":
        return this.#requireCoordination().submitWorkerReport(req.args);
      case "worker.routeFeedback":
        return this.#requireCoordination().routeFeedback(req.args);
      case "reviewer.spawn":
        return this.#requireCoordination().spawnReviewer(req.args);
      case "session.list": {
        const args = SessionListArgsSchema.parse(req.args ?? {});
        const sessions =
          this.#coordination !== undefined
            ? this.#coordination.listAllSessions(args.workspaceId)
            : this.#agents.listSessions(args.workspaceId);
        if (!args.includeVisuals) return { sessions };
        const replies = [...sessions]
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .slice(0, 8)
          .flatMap((s) =>
            this.#agents.getSession(s.sessionId) !== undefined
              ? this.#agents.visualReply(s.sessionId)
              : [],
          );
        return { sessions, replies };
      }
      case "context.list": {
        if (!this.#contextStore) {
          throw new SupaplaneError({ code: "not_found", message: "Context store unavailable." });
        }
        return this.#contextStore.request("context.list", req.args);
      }
      case "context.search": {
        if (!this.#contextStore) {
          throw new SupaplaneError({ code: "not_found", message: "Context store unavailable." });
        }
        return this.#contextStore.request("context.search", req.args);
      }
      case "context.read": {
        if (!this.#contextStore) {
          throw new SupaplaneError({ code: "not_found", message: "Context store unavailable." });
        }
        return this.#contextStore.request("context.read", req.args);
      }
      case "context.create": {
        if (!this.#contextStore) {
          throw new SupaplaneError({ code: "not_found", message: "Context store unavailable." });
        }
        const result = await this.#contextStore.request("context.create", req.args);
        this.#maybeBroadcastContextChanged(result.projectId, result.change);
        return result;
      }
      case "context.update": {
        if (!this.#contextStore) {
          throw new SupaplaneError({ code: "not_found", message: "Context store unavailable." });
        }
        const result = await this.#contextStore.request("context.update", req.args);
        this.#maybeBroadcastContextChanged(result.projectId, result.change);
        return result;
      }
      case "context.delete": {
        if (!this.#contextStore) {
          throw new SupaplaneError({ code: "not_found", message: "Context store unavailable." });
        }
        const result = await this.#contextStore.request("context.delete", req.args);
        this.#maybeBroadcastContextChanged(result.projectId, result.change);
        return result;
      }
      default:
        throw new SupaplaneError({ code: "not_found", message: `Unknown rpc: ${req.rpc}` });
    }
  }

  #requireCoordination(): CoordinationService {
    if (this.#coordination === undefined) {
      throw new SupaplaneError({
        code: "not_found",
        message: "Coordination service is not enabled on this daemon",
      });
    }
    return this.#coordination;
  }

  #providerId(req: RpcRequest): string {
    return ProviderArgsSchema.parse(req.args).providerId;
  }
}
