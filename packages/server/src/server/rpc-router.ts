import { z } from "zod";
import type { Logger } from "pino";
import {
  MediaReadSchema,
  SupaplaneError,
  WorkspaceChangesArgsSchema,
  type RpcRequest,
  type RpcResponse,
} from "@echohello/protocol";
import { inspectChanges } from "./inspect-changes.js";

import type { AgentManager } from "./agent/agent-manager.js";
import type { TaskScheduler } from "./task-scheduler.js";
import type { SessionMetadataStore } from "./session-metadata.js";
import type { TranscriptHistory } from "./transcript-history.js";
import type { WorkspaceRegistry } from "./workspace-registry.js";
import type { WorktreeService } from "./worktree-service.js";

export interface RpcRouterOptions {
  metadata?: SessionMetadataStore;
  history?: TranscriptHistory;
  tasks?: TaskScheduler;
  workspaces: WorkspaceRegistry;
  agents: AgentManager;
  worktrees: WorktreeService;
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
  readonly #workspaces: WorkspaceRegistry;
  readonly #agents: AgentManager;
  readonly #worktrees: WorktreeService;
  readonly #logger: Logger;

  constructor(options: RpcRouterOptions) {
    this.#metadata = options.metadata;
    this.#history = options.history;
    this.#tasks = options.tasks;
    this.#workspaces = options.workspaces;
    this.#agents = options.agents;
    this.#worktrees = options.worktrees;
    this.#logger = options.logger.child({ module: "rpc-router" });
  }

  async handle(req: RpcRequest): Promise<RpcResponse> {
    try {
      const result = await this.#route(req);
      return { kind: "rpc_response", rpc: req.rpc, requestId: req.requestId, ok: true, result };
    } catch (err) {
      const code = err instanceof SupaplaneError ? err.code : "internal";
      const message = err instanceof Error ? err.message : String(err);
      this.#logger.warn({ rpc: req.rpc, code, err: message }, "rpc failed");
      return {
        kind: "rpc_response",
        rpc: req.rpc,
        requestId: req.requestId,
        ok: false,
        error: { code, message },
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
      case "session.list": {
        const args = SessionListArgsSchema.parse(req.args ?? {});
        const sessions = this.#agents.listSessions(args.workspaceId);
        if (!args.includeVisuals) return { sessions };
        const replies = [...sessions]
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .slice(0, 8)
          .flatMap((s) => this.#agents.visualReply(s.sessionId));
        return { sessions, replies };
      }
      default:
        throw new SupaplaneError({ code: "not_found", message: `Unknown rpc: ${req.rpc}` });
    }
  }

  #providerId(req: RpcRequest): string {
    return ProviderArgsSchema.parse(req.args).providerId;
  }
}
