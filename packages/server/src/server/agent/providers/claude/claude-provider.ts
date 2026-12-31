import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";

import {
  createSdkMcpServer,
  tool,
  listSessions,
  query,
  type CanUseTool,
  type Options,
  type PermissionMode,
  type Query,
  type SDKMessage,
  type SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import {
  AppOpenSchema,
  ContextCreateArgsSchema,
  ContextDeleteArgsSchema,
  ContextListArgsSchema,
  ContextReadArgsSchema,
  ContextSearchArgsSchema,
  ContextUpdateArgsSchema,
  HtmlRenderSchema,
  MediaPostSchema,
  ProviderError,
  ReviewerSpawnArgsSchema,
  WorkerInterruptArgsSchema,
  WorkerListArgsSchema,
  WorkerMessageArgsSchema,
  WorkerReportArgsSchema,
  WorkerRouteFeedbackArgsSchema,
  WorkerSpawnArgsSchema,
  WorkerStopArgsSchema,
  type ContextRpcName,
  type CoordinationRpcName,
  type ProviderMode,
  type ProviderModel,
} from "@echohello/protocol";

import type {
  AgentClient,
  AgentEventSink,
  AgentSession,
  AgentSessionHandle,
  CoordinationToolBridge,
  CreateSessionArgs,
  ImportableSession,
  ResumeSessionArgs,
} from "../../agent-sdk-types.js";
import { sanitizedSessionEnv, SessionPolicyGate } from "../../session-policy-gate.js";
import { VisualPermissions } from "./visual-permissions.js";
import { ClaudeToolCallMapper } from "./tool-call-mapper.js";

const CLAUDE_MODELS: ProviderModel[] = [
  { id: "sonnet", label: "Claude Sonnet", reasoning: true, vision: true },
  { id: "opus", label: "Claude Opus", reasoning: true, vision: true },
  { id: "haiku", label: "Claude Haiku", reasoning: false, vision: true },
];

const CLAUDE_MODES: ProviderMode[] = [
  { id: "default", label: "Default", isUnattended: false, features: [] },
  { id: "plan", label: "Plan", isUnattended: false, features: ["read-only"] },
  { id: "accept-edits", label: "Accept edits", isUnattended: false, features: ["auto-edit"] },
  {
    id: "bypass",
    label: "Bypass permissions",
    description: "Auto-accept all tool calls. Unattended runs only.",
    isUnattended: true,
    features: ["unattended"],
  },
];

const MODE_TO_PERMISSION: Record<string, PermissionMode> = {
  default: "default",
  plan: "plan",
  "accept-edits": "acceptEdits",
  bypass: "bypassPermissions",
};

const INIT_TIMEOUT_MS = 30_000;

type ClaudeQuery = Pick<Query, "close" | "interrupt"> &
  AsyncIterable<SDKMessage> & {
    initializationResult(): Promise<unknown>;
  };

type StartClaudeQuery = (...args: Parameters<typeof query>) => ClaudeQuery;

export interface ClaudeAgentClientOptions {
  /** Override the provider id (used by config overlays that alias the provider). */
  id?: string;
  /** Provider binary + args, e.g. `["claude"]`. */
  command?: string[];
  query?: StartClaudeQuery;
}

class ClaudeAgentSession implements AgentSession {
  readonly #query: ClaudeQuery;
  readonly #queue: MessageQueue;
  readonly #abortController: AbortController;
  readonly #sessionId: () => string;

  constructor(
    readonly permissions: VisualPermissions,
    query_: ClaudeQuery,
    queue: MessageQueue,
    abortController: AbortController,
    sessionId: () => string,
  ) {
    this.#query = query_;
    this.#queue = queue;
    this.#abortController = abortController;
    this.#sessionId = sessionId;
  }

  send(prompt: string, attachments?: unknown[]): Promise<void> {
    void attachments;
    this.#enqueue(prompt);
    return Promise.resolve();
  }

  steer(prompt: string): Promise<void> {
    this.#enqueue(prompt, "now");
    return Promise.resolve();
  }

  #enqueue(prompt: string, priority?: SDKUserMessage["priority"]): void {
    const message: SDKUserMessage = {
      type: "user",
      session_id: this.#sessionId(),
      parent_tool_use_id: null,
      message: { role: "user", content: prompt },
      ...(priority ? { priority, origin: { kind: "human" } } : {}),
    };
    this.#queue.push(message);
  }

  listPendingPermissions() {
    return this.permissions.list();
  }
  resolvePermission(id: string, decision: import("../../agent-sdk-types.js").PermissionDecision) {
    return this.permissions.decide(id, decision);
  }
  async abort(): Promise<void> {
    this.permissions.cancel();
    try {
      await this.#query.interrupt();
    } catch {
      this.#abortController.abort();
    }
  }

  dispose(): Promise<void> {
    this.permissions.cancel();
    this.#queue.close();
    this.#query.close();
    this.#abortController.abort();
    return Promise.resolve();
  }
}

class MessageQueue {
  readonly #pending: SDKUserMessage[] = [];
  #waiter: (() => void) | null = null;
  #closed = false;

  push(message: SDKUserMessage): void {
    if (this.#closed) return;
    this.#pending.push(message);
    this.#wake();
  }

  close(): void {
    this.#closed = true;
    this.#wake();
  }

  async *iterate(): AsyncIterable<SDKUserMessage> {
    for (;;) {
      const next = this.#pending.shift();
      if (next !== undefined) {
        yield next;
        continue;
      }
      if (this.#closed) return;
      await new Promise<void>((resolvePromise) => {
        this.#waiter = resolvePromise;
      });
      this.#waiter = null;
    }
  }

  #wake(): void {
    const waiter = this.#waiter;
    this.#waiter = null;
    waiter?.();
  }
}

/**
 * Claude Code provider (`@anthropic-ai/claude-agent-sdk`). Spawns one
 * streaming-input `query()` per session; user prompts are pushed through an
 * async queue after the `system/init` message yields the upstream session id.
 */
/** Built-in tools that write files or run commands, removed from restricted sessions. */
const RESTRICTED_DISALLOWED_TOOLS = ["Bash", "Write", "Edit", "MultiEdit", "NotebookEdit"] as const;

export class ClaudeAgentClient implements AgentClient {
  readonly providerId: string;
  readonly #command: string[];
  readonly #query: StartClaudeQuery;

  constructor(options: ClaudeAgentClientOptions = {}) {
    this.providerId = options.id ?? "claude";
    this.#command = options.command ?? ["claude"];
    this.#query = options.query ?? query;
  }

  createSession(args: CreateSessionArgs, emit: AgentEventSink): Promise<AgentSessionHandle> {
    return this.#spawn(args, emit);
  }

  resumeSession(args: ResumeSessionArgs, emit: AgentEventSink): Promise<AgentSessionHandle> {
    const modelId =
      args.overrides?.modelId ??
      (typeof args.handle.metadata?.modelId === "string"
        ? args.handle.metadata.modelId
        : undefined);
    const modeId =
      args.overrides?.modeId ??
      (typeof args.handle.metadata?.modeId === "string" ? args.handle.metadata.modeId : undefined);
    return this.#spawn(
      {
        cwd: args.cwd,
        ...(args.postMedia ? { postMedia: args.postMedia } : {}),
        ...(modelId !== undefined ? { modelId } : {}),
        ...(args.apps ? { apps: args.apps } : {}),
        ...(modeId !== undefined ? { modeId } : {}),
        ...(args.policy !== undefined ? { policy: args.policy } : {}),
        ...(args.env !== undefined ? { env: args.env } : {}),
        ...(args.coordinationTools !== undefined
          ? { coordinationTools: args.coordinationTools }
          : {}),
      },
      emit,
      args.handle.sessionId,
    );
  }

  listModels(): Promise<ProviderModel[]> {
    return Promise.resolve(CLAUDE_MODELS);
  }

  listModes(): Promise<ProviderMode[]> {
    return Promise.resolve(CLAUDE_MODES);
  }

  async listImportableSessions(): Promise<ImportableSession[]> {
    try {
      const sessions = await listSessions();
      return sessions.map((s) => {
        const title = s.customTitle ?? s.summary;
        return {
          sessionId: s.sessionId,
          ...(title.length > 0 ? { title } : {}),
          ...(s.cwd !== undefined ? { cwd: s.cwd } : {}),
          updatedAt: s.lastModified,
        };
      });
    } catch {
      return [];
    }
  }

  async getDiagnostic(): Promise<{ diagnostic: string }> {
    const [bin, ...baseArgs] = this.#command;
    if (bin === undefined) {
      throw new ProviderError({ message: "claude provider has no command configured" });
    }
    return new Promise((resolvePromise, rejectPromise) => {
      execFile(bin, [...baseArgs, "--version"], { timeout: 5000 }, (err, stdout, stderr) => {
        if (err) {
          rejectPromise(
            new ProviderError({
              code: "provider_unavailable",
              message: `claude CLI unavailable: ${stderr || err.message}`,
              cause: err,
            }),
          );
          return;
        }
        resolvePromise({ diagnostic: `claude ${stdout.trim()}` });
      });
    });
  }

  async #spawn(
    args: CreateSessionArgs,
    emit: AgentEventSink,
    resumeSessionId?: string,
  ): Promise<AgentSessionHandle> {
    const queue = new MessageQueue();
    const abortController = new AbortController();
    const sessionId = resumeSessionId ?? randomUUID();
    const permissions = new VisualPermissions(emit);
    const policyGate = args.policy !== undefined ? new SessionPolicyGate(args.policy) : undefined;
    const effectiveModeId =
      args.policy !== undefined && args.policy.executionMode !== "read_write"
        ? "plan"
        : args.modeId;
    const canUseTool: CanUseTool = async (name, input, extra) => {
      if (policyGate !== undefined) {
        const verdict = policyGate.evaluateToolCall({ toolName: name });
        if (!verdict.allowed) {
          emit({ type: "error", code: "forbidden", message: verdict.reason, ts: Date.now() });
          return { behavior: "deny", message: verdict.reason };
        }
        if (name.startsWith("mcp__supaplane__") && !VISUAL_TOOL_NAMES.has(name)) {
          return { behavior: "allow" };
        }
      }
      return permissions.request(name, input, extra);
    };
    const coordinationMcpTools = buildCoordinationMcpTools(args.coordinationTools);
    const restricted = args.policy !== undefined && args.policy.executionMode !== "read_write";
    const options: Options = {
      canUseTool,
      cwd: args.cwd,
      abortController,
      env: sanitizedSessionEnv(process.env, args.env),
      mcpServers: {
        supaplane: {
          ...createSdkMcpServer({
            name: "supaplane",
            tools: [
              ...coordinationMcpTools,
              ...(args.apps?.servers.length
                ? [
                    tool(
                      "mcp_app_open",
                      "Display a configured read-only MCP App inline. Supply server and arguments object. Available servers: " +
                        args.apps.servers.join(", "),
                      AppOpenSchema.shape,
                      async (input) => {
                        try {
                          await args.apps?.open(AppOpenSchema.parse(input));
                          return { content: [{ type: "text", text: "App displayed." }] };
                        } catch {
                          return {
                            isError: true,
                            content: [{ type: "text", text: "App unavailable or denied." }],
                          };
                        }
                      },
                    ),
                  ]
                : []),
              tool(
                "media_post",
                "Display 1-4 relative workspace files inline. Supply alt text for each and optional WebVTT captions, plus an optional gallery caption. PNG, JPEG, GIF, WebP, WAV, MP4 or WebM up to 8 MiB each.",
                MediaPostSchema.shape,
                async (input) => {
                  try {
                    if (args.postMedia) {
                      await args.postMedia(MediaPostSchema.parse(input));
                      return { content: [{ type: "text", text: "Media displayed." }] };
                    }
                  } catch {
                    /* Do not return local paths to the model. */
                  }
                  return {
                    isError: true,
                    content: [
                      {
                        type: "text",
                        text: "Could not display media. Check file type, size and workspace path.",
                      },
                    ],
                  };
                },
              ),
              tool(
                "html_render",
                "Show a self-contained interactive HTML fragment inline between Markdown messages. Include inline CSS and JS only, no network or host calls. Supply a title and a plain text fallback. Maximum 64 KiB.",
                HtmlRenderSchema.shape,
                async () => ({ content: [{ type: "text", text: "Visual accepted." }] }),
              ),
            ],
          }),
        },
      },
      permissionMode: resolvePermissionMode(effectiveModeId),
      // Restricted sessions ignore repository settings, whose allow rules could pre-approve tools.
      ...(restricted
        ? { settingSources: [], disallowedTools: [...RESTRICTED_DISALLOWED_TOOLS] }
        : {}),
      ...(args.modelId !== undefined ? { model: args.modelId } : {}),
      ...(resumeSessionId !== undefined ? { resume: resumeSessionId } : { sessionId }),
    };

    const mapper = new ClaudeToolCallMapper();
    let queryHandle: ClaudeQuery;
    try {
      queryHandle = this.#query({ prompt: queue.iterate(), options });
    } catch (err) {
      throw new ProviderError({ message: "failed to start claude session", cause: err });
    }

    const consume = async (): Promise<void> => {
      try {
        for await (const message of queryHandle) {
          for (const event of mapper.map(message)) {
            emit(event);
          }
        }
      } catch (err) {
        const error =
          err instanceof Error ? err : new ProviderError({ message: String(err), cause: err });
        if (abortController.signal.aborted) return;

        emit({
          type: "error",
          code: "provider_error",
          message: error.message,
          ts: Date.now(),
        });
      }
    };
    void consume();

    // Streaming input only yields a system init message after the first prompt.
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        queryHandle.initializationResult(),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(
            () => reject(new ProviderError({ code: "timeout", message: "claude init timed out" })),
            INIT_TIMEOUT_MS,
          );
        }),
      ]);
    } catch (err) {
      queue.close();
      queryHandle.close();
      throw err instanceof Error ? new ProviderError({ message: err.message, cause: err }) : err;
    } finally {
      clearTimeout(timeout);
    }
    const session = new ClaudeAgentSession(
      permissions,
      queryHandle,
      queue,
      abortController,
      () => sessionId,
    );

    return {
      session,
      handle: {
        provider: this.providerId,
        sessionId,
        metadata: {
          cwd: args.cwd,
          ...(args.modelId !== undefined ? { modelId: args.modelId } : {}),
          ...(args.modeId !== undefined ? { modeId: args.modeId } : {}),
        },
      },
    };
  }
}

function resolvePermissionMode(modeId: string | undefined): PermissionMode {
  if (modeId === undefined) return "default";
  return MODE_TO_PERMISSION[modeId] ?? "default";
}

const VISUAL_TOOL_NAMES = new Set([
  "mcp__supaplane__media_post",
  "mcp__supaplane__mcp_app_open",
  "mcp__supaplane__html_render",
]);

function buildCoordinationMcpTools(bridge: CoordinationToolBridge | undefined) {
  if (bridge === undefined) return [];
  const allowed = new Set<CoordinationRpcName | ContextRpcName>(bridge.allowedRpcs);
  const runTool = async (rpc: CoordinationRpcName | ContextRpcName, input: unknown) => {
    try {
      const result = await bridge.invoke(rpc, input);
      return { content: [{ type: "text" as const, text: JSON.stringify(result) }] };
    } catch (err) {
      return {
        isError: true,
        content: [
          {
            type: "text" as const,
            text: err instanceof Error ? err.message : String(err),
          },
        ],
      };
    }
  };

  const defs = [];
  const contextListShape = ContextListArgsSchema.omit({ projectId: true }).shape;
  const contextSearchShape = ContextSearchArgsSchema.omit({ projectId: true }).shape;
  const contextReadShape = ContextReadArgsSchema.omit({ projectId: true }).shape;
  const contextCreateShape = ContextCreateArgsSchema.omit({
    projectId: true,
    sessionId: true,
  }).shape;
  const contextUpdateShape = ContextUpdateArgsSchema.omit({
    projectId: true,
    sessionId: true,
  }).shape;
  const contextDeleteShape = ContextDeleteArgsSchema.omit({
    projectId: true,
    sessionId: true,
  }).shape;
  if (allowed.has("context.list")) {
    defs.push(
      tool(
        "context_list",
        "List shared project context. Omit sinceRevision for a full snapshot.",
        contextListShape,
        async (input) => runTool("context.list", input),
      ),
    );
  }
  if (allowed.has("context.search")) {
    defs.push(
      tool("context_search", "Search shared project context.", contextSearchShape, async (input) =>
        runTool("context.search", input),
      ),
    );
  }
  if (allowed.has("context.read")) {
    defs.push(
      tool(
        "context_read",
        "Read a shared project context entry.",
        contextReadShape,
        async (input) => runTool("context.read", input),
      ),
    );
  }
  if (allowed.has("context.create")) {
    defs.push(
      tool(
        "context_create",
        "Publish a decision, research note, convention or artifact to shared project context.",
        contextCreateShape,
        async (input) => runTool("context.create", input),
      ),
    );
  }
  if (allowed.has("context.update")) {
    defs.push(
      tool(
        "context_update",
        "Update shared project context using optimistic concurrency.",
        contextUpdateShape,
        async (input) => runTool("context.update", input),
      ),
    );
  }
  if (allowed.has("context.delete")) {
    defs.push(
      tool(
        "context_delete",
        "Delete shared project context using optimistic concurrency.",
        contextDeleteShape,
        async (input) => runTool("context.delete", input),
      ),
    );
  }
  if (allowed.has("project.list")) {
    defs.push(
      tool("project_list", "List registered Supaplane projects.", {}, async () =>
        runTool("project.list", {}),
      ),
    );
  }
  if (allowed.has("worker.spawn")) {
    defs.push(
      tool(
        "worker_spawn",
        "Spawn an isolated worktree-backed worker session for this project.",
        WorkerSpawnArgsSchema._def.schema.shape,
        async (input) => runTool("worker.spawn", input),
      ),
    );
  }
  if (allowed.has("worker.list")) {
    defs.push(
      tool(
        "worker_list",
        "List worker and reviewer sessions for this project.",
        WorkerListArgsSchema.shape,
        async (input) => runTool("worker.list", input),
      ),
    );
  }
  if (allowed.has("worker.message")) {
    defs.push(
      tool(
        "worker_message",
        "Send or steer a prompt to a worker session.",
        WorkerMessageArgsSchema.shape,
        async (input) => runTool("worker.message", input),
      ),
    );
  }
  if (allowed.has("worker.interrupt")) {
    defs.push(
      tool(
        "worker_interrupt",
        "Interrupt the active turn of a running worker session.",
        WorkerInterruptArgsSchema.shape,
        async (input) => runTool("worker.interrupt", input),
      ),
    );
  }
  if (allowed.has("worker.stop")) {
    defs.push(
      tool(
        "worker_stop",
        "Stop a worker session and optionally clean up its managed worktree.",
        WorkerStopArgsSchema.shape,
        async (input) => runTool("worker.stop", input),
      ),
    );
  }
  if (allowed.has("worker.report")) {
    defs.push(
      tool(
        "worker_report",
        "Submit a compact structured checkpoint, blocked, or done report (summary <= 1 KiB) to your coordinator.",
        WorkerReportArgsSchema.shape,
        async (input) => runTool("worker.report", input),
      ),
    );
  }
  if (allowed.has("worker.routeFeedback")) {
    defs.push(
      tool(
        "worker_route_feedback",
        "Route structured review findings or verification failures back to the owning worker session.",
        WorkerRouteFeedbackArgsSchema._def.schema.shape,
        async (input) => runTool("worker.routeFeedback", input),
      ),
    );
  }
  if (allowed.has("reviewer.spawn")) {
    defs.push(
      tool(
        "reviewer_spawn",
        "Spawn a read-only detached-snapshot reviewer session for a target worker.",
        ReviewerSpawnArgsSchema.shape,
        async (input) => runTool("reviewer.spawn", input),
      ),
    );
  }
  return defs;
}
