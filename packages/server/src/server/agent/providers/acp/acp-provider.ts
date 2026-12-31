import { randomUUID } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { Readable, Writable } from "node:stream";

import {
  ClientApp,
  ndJsonStream,
  type ActiveSession,
  type ClientConnection,
  type McpServer,
  type SessionUpdate,
  type ToolCall,
  type ToolCallUpdate,
} from "@agentclientprotocol/sdk";
import { ProviderError, type ProviderModel, type ProviderMode } from "@echohello/protocol";

import type {
  AgentClient,
  AgentEventSink,
  AgentSession,
  AgentSessionHandle,
  CreateSessionArgs,
  ImportableSession,
  PermissionDecision,
  ResumeSessionArgs,
  SessionScopedEvent,
} from "../../agent-sdk-types.js";
import {
  PermissionGate,
  respondToAcpPermission,
  type PermissionApproval,
  type ToolPolicyEvaluator,
} from "./permission-decision.js";
import {
  isMutatingAcpToolKind,
  sanitizedSessionEnv,
  SessionPolicyGate,
  type PolicyDecision,
  type ToolEvaluationInput,
} from "../../session-policy-gate.js";

export interface AcpAgentClientOptions {
  /** Provider id (e.g. "cursor", or any user-defined id via `extends: "acp"`). */
  id: string;
  /** Binary + args that starts the agent in ACP mode, e.g. ["cursor-agent", "acp"]. */
  command: string[];
  /** Extra env overlaid on the daemon's environment for the agent process. */
  env?: Record<string, string>;
  /**
   * `automatic` selects an allow option immediately. `interactive` waits for
   * `permission.resolve`. Defaults to automatic.
   */
  approval?: PermissionApproval;
  /** Injectable subprocess launcher, used by provider tests. */
  spawn?: typeof spawn;
  /** Injectable ACP connector, used to inspect session configuration in tests. */
  connect?: (app: ClientApp, stream: ReturnType<typeof ndJsonStream>) => ClientConnection;
}

export class AcpAgentSession implements AgentSession {
  readonly #connection: ClientConnection;
  readonly #active: ActiveSession;
  readonly #child: ChildProcess;
  readonly #emit: AgentEventSink;
  readonly #gate: PermissionGate;

  constructor(deps: {
    connection: ClientConnection;
    active: ActiveSession;
    child: ChildProcess;
    emit: AgentEventSink;
    gate: PermissionGate;
  }) {
    this.#connection = deps.connection;
    this.#active = deps.active;
    this.#child = deps.child;
    this.#emit = deps.emit;
    this.#gate = deps.gate;
  }

  async send(prompt: string, attachments?: unknown[]): Promise<void> {
    void attachments;
    this.#emit({ type: "status", status: "running", ts: Date.now() });
    await this.#active.prompt(prompt).catch((err: unknown) => {
      this.#emit({
        type: "error",
        code: "provider_error",
        message: err instanceof Error ? err.message : String(err),
        ts: Date.now(),
      });
    });
  }

  async abort(): Promise<void> {
    this.#gate.abortAll();
    await this.#connection.agent
      .notify("session/cancel", { sessionId: this.#active.sessionId })
      .catch(() => undefined);
  }

  resolvePermission(requestId: string, decision: PermissionDecision): "resolved" | "absent" {
    if (!this.#gate.has(requestId)) return "absent";
    this.#gate.decide(requestId, decision);
    return "resolved";
  }

  listPendingPermissions(): readonly {
    requestId: string;
    reason: string;
    payload: unknown;
    ts: number;
  }[] {
    return this.#gate.list().map(({ requestId, reason, payload, ts }) => ({
      requestId,
      reason,
      payload,
      ts,
    }));
  }

  dispose(): Promise<void> {
    this.#gate.cancelAll();
    this.#active.dispose();
    this.#connection.close();
    this.#child.kill();
    return Promise.resolve();
  }
}

/**
 * Generic ACP provider: spawns the agent binary and speaks Agent Client
 * Protocol NDJSON over stdio. Cursor and user-defined `extends: "acp"`
 * providers are this class with different `command`s.
 *
 * Subclasses may override `toolSnapshotTransformer` to reshape provider-native
 * tool call payloads before they are emitted as `tool.start`/`tool.result`.
 */
export class AcpAgentClient implements AgentClient {
  readonly providerId: string;
  readonly #command: string[];
  readonly #env: Record<string, string> | undefined;
  readonly #approval: PermissionApproval;
  readonly #spawnChild: typeof spawn;
  readonly #connect: NonNullable<AcpAgentClientOptions["connect"]>;

  constructor(options: AcpAgentClientOptions) {
    this.providerId = options.id;
    this.#command = options.command;
    this.#env = options.env;
    this.#approval = options.approval ?? "automatic";
    this.#spawnChild = options.spawn ?? spawn;
    this.#connect = options.connect ?? ((app, stream): ClientConnection => app.connect(stream));
  }

  createSession(args: CreateSessionArgs, emit: AgentEventSink): Promise<AgentSessionHandle> {
    return this.#spawn(args.cwd, emit, args);
  }

  resumeSession(args: ResumeSessionArgs, emit: AgentEventSink): Promise<AgentSessionHandle> {
    // ACP `session/load` support varies by agent; spawn fresh and let the
    // agent's own history surface via its UI for now.
    return this.#spawn(args.cwd, emit, {
      cwd: args.cwd,
      ...(args.overrides?.modelId !== undefined ? { modelId: args.overrides.modelId } : {}),
      ...(args.overrides?.modeId !== undefined ? { modeId: args.overrides.modeId } : {}),
      ...(args.policy !== undefined ? { policy: args.policy } : {}),
      ...(args.env !== undefined ? { env: args.env } : {}),
      ...(args.coordinationTools !== undefined
        ? { coordinationTools: args.coordinationTools }
        : {}),
    });
  }

  listModels(): Promise<ProviderModel[]> {
    // ACP has no model-listing method; models are runtime/session-scoped.
    return Promise.resolve([]);
  }

  listModes(): Promise<ProviderMode[]> {
    // Modes arrive on `session/new` (SessionModeState); surfaced post-connect.
    return Promise.resolve([]);
  }

  listImportableSessions(): Promise<ImportableSession[]> {
    return Promise.resolve([]);
  }

  /** Hook for subclasses: reshape ACP tool payloads before emission. */
  protected toolSnapshotTransformer(
    snapshot: ToolCall | ToolCallUpdate,
  ): ToolCall | ToolCallUpdate {
    return snapshot;
  }

  async #spawn(
    cwd: string,
    emit: AgentEventSink,
    args: CreateSessionArgs,
  ): Promise<AgentSessionHandle> {
    const [bin, ...binArgs] = this.#command;
    if (bin === undefined) {
      throw new ProviderError({ message: `${this.providerId} provider has no command configured` });
    }

    const child = this.#spawnChild(bin, binArgs, {
      cwd,
      env: sanitizedSessionEnv(process.env, { ...this.#env, ...args.env }),
      stdio: ["pipe", "pipe", "inherit"],
    });
    child.on("error", (err) => {
      emit({ type: "error", code: "provider_unavailable", message: err.message, ts: Date.now() });
    });
    if (child.stdout === null || child.stdin === null) {
      throw new ProviderError({ message: `${this.providerId} agent stdio unavailable` });
    }

    const app = new ClientApp();
    const gate = new PermissionGate();
    const policyGate = args.policy !== undefined ? new SessionPolicyGate(args.policy) : undefined;
    this.#registerPermissionHandler(app, emit, gate, policyGate, args.env);

    const stream = ndJsonStream(
      Writable.toWeb(child.stdin) as WritableStream<Uint8Array>,
      Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>,
    );
    const connection = this.#connect(app, stream);

    let active: ActiveSession;
    try {
      const mcpServers = coordinationMcpServers(args.env);
      active = await (
        mcpServers === undefined
          ? connection.agent.buildSession(cwd)
          : connection.agent.buildSession({ cwd, mcpServers })
      ).start();
    } catch (err) {
      child.kill();
      throw new ProviderError({
        code: "provider_unavailable",
        message: `${this.providerId} agent failed to start an ACP session`,
        cause: err,
      });
    }

    void this.#pumpUpdates(active, emit);

    return {
      session: new AcpAgentSession({ connection, active, child, emit, gate }),
      handle: {
        provider: this.providerId,
        sessionId: active.sessionId,
        metadata: {
          cwd,
          ...(args.modelId !== undefined ? { modelId: args.modelId } : {}),
          ...(args.modeId !== undefined ? { modeId: args.modeId } : {}),
        },
      },
    };
  }

  #registerPermissionHandler(
    app: ClientApp,
    emit: AgentEventSink,
    gate: PermissionGate,
    policyGate?: SessionPolicyGate,
    env?: Record<string, string>,
  ): void {
    const evaluator: ToolPolicyEvaluator | undefined =
      policyGate !== undefined
        ? coordinationAwarePolicyGate(policyGate, coordinationMcpServers(env) !== undefined)
        : undefined;
    app.onRequest("session/request_permission", async (ctx) => {
      const params = ctx.params;
      const requestId =
        this.#approval === "interactive"
          ? `perm_${randomUUID()}`
          : String(ctx.requestId ?? Date.now());
      const toolKind = typeof params.toolCall.kind === "string" ? params.toolCall.kind : undefined;
      const sessionToolName =
        typeof params.toolCall.name === "string" ? params.toolCall.name : undefined;
      const outcome = await respondToAcpPermission({
        options: params.options,
        approval: this.#approval,
        requestId,
        gate,
        emit,
        reason: params.toolCall.title ?? "permission requested",
        payload: params,
        now: Date.now(),
        ...(evaluator !== undefined ? { policyGate: evaluator } : {}),
        ...(sessionToolName !== undefined ? { toolName: sessionToolName } : {}),
        ...(toolKind !== undefined ? { toolKind } : {}),
      });
      return { outcome };
    });
  }

  async #pumpUpdates(active: ActiveSession, emit: AgentEventSink): Promise<void> {
    try {
      for (;;) {
        const message = await active.nextUpdate();
        if (message.kind === "stop") {
          emit({ type: "status", status: "idle", ts: Date.now() });
          continue;
        }
        for (const event of this.#mapUpdate(message.update)) {
          emit(event);
        }
      }
    } catch {
      // Connection closed or session disposed.
    }
  }

  #mapUpdate(update: SessionUpdate): SessionScopedEvent[] {
    const ts = Date.now();
    switch (update.sessionUpdate) {
      case "agent_message_chunk": {
        const text = contentText(update.content);
        if (text.length === 0) return [];
        return [{ type: "message.delta", partId: update.messageId ?? "msg", text, ts }];
      }
      case "agent_thought_chunk": {
        const text = contentText(update.content);
        if (text.length === 0) return [];
        return [
          {
            type: "message.delta",
            partId: update.messageId ?? "thought",
            text,
            reasoning: true,
            ts,
          },
        ];
      }
      case "tool_call": {
        const snapshot = this.toolSnapshotTransformer(update);
        return [
          {
            type: "tool.start",
            toolCallId: snapshot.toolCallId,
            name: toolName(snapshot),
            input: toolInput(snapshot),
            ts,
          },
        ];
      }
      case "tool_call_update": {
        const snapshot = this.toolSnapshotTransformer(update);
        if (snapshot.status !== "completed" && snapshot.status !== "failed") return [];
        return [
          {
            type: "tool.result",
            toolCallId: snapshot.toolCallId,
            output: toolOutput(snapshot),
            durationMs: 0,
            ts,
          },
        ];
      }
      default:
        return [];
    }
  }
}

const COORDINATION_MCP_TOOLS = [
  "project_list",
  "worker_spawn",
  "worker_list",
  "worker_message",
  "worker_interrupt",
  "worker_stop",
  "worker_report",
  "worker_route_feedback",
  "reviewer_spawn",
  "context_list",
  "context_search",
  "context_read",
  "context_create",
  "context_update",
  "context_delete",
] as const;

function coordinationMcpUrl(env?: Record<string, string>): string | undefined {
  const direct = env?.SUPAPLANE_MCP_URL;
  if (direct !== undefined && direct.length > 0) return direct;
  const rpc = env?.SUPAPLANE_COORDINATION_URL;
  if (rpc !== undefined && rpc.length > 0) return rpc.replace(/\/rpc\/?$/u, "/mcp");
  return undefined;
}

function coordinationMcpServers(env?: Record<string, string>): McpServer[] | undefined {
  const url = coordinationMcpUrl(env);
  const token = env?.SUPAPLANE_CAPABILITY_TOKEN;
  if (url === undefined || token === undefined) return undefined;
  return [
    {
      type: "http",
      name: "supaplane_coordination",
      url,
      headers: [{ name: "authorization", value: `Bearer ${token}` }],
    },
  ];
}

/**
 * ACP reports MCP tool calls with non-read-only kinds in many agents. Prefer
 * the structured tool name and allow only exact canonical MCP identifiers.
 * Title fallback is restricted to non-mutating kinds so an edit/write call
 * cannot impersonate an allowed MCP tool by choosing a matching title.
 */
export function coordinationAwarePolicyGate(
  gate: SessionPolicyGate,
  coordinationEnabled: boolean,
): ToolPolicyEvaluator {
  return {
    evaluateToolCall(input: ToolEvaluationInput): PolicyDecision {
      const titleFallbackAllowed =
        input.toolKind !== undefined && !isMutatingAcpToolKind(input.toolKind);
      const identifier = input.toolName ?? (titleFallbackAllowed ? input.title : undefined);
      if (coordinationEnabled && identifier !== undefined) {
        const normalized = identifier.trim().toLowerCase();
        for (const name of COORDINATION_MCP_TOOLS) {
          const identifiers = [
            name,
            `mcp__supaplane__${name}`,
            `mcp__supaplane_coordination__${name}`,
            `supaplane_coordination.${name}`,
            `supaplane_coordination__${name}`,
            `supaplane_coordination:${name}`,
          ];
          if (identifiers.includes(normalized)) {
            return gate.evaluateToolCall({ toolName: `mcp__supaplane__${name}` });
          }
        }
      }
      return gate.evaluateToolCall({
        ...(input.toolKind !== undefined ? { toolKind: input.toolKind } : {}),
        ...(input.title !== undefined ? { title: input.title } : {}),
      });
    },
  };
}

function contentText(content: unknown): string {
  if (typeof content !== "object" || content === null) return "";
  const block = content as Record<string, unknown>;
  if (block.type === "text" && typeof block.text === "string") return block.text;
  return "";
}

function toolName(snapshot: ToolCall | ToolCallUpdate): string {
  return snapshot.title ?? "tool";
}

function toolInput(snapshot: ToolCall | ToolCallUpdate): unknown {
  return "rawInput" in snapshot ? snapshot.rawInput : undefined;
}

function toolOutput(snapshot: ToolCall | ToolCallUpdate): unknown {
  if ("rawOutput" in snapshot && snapshot.rawOutput !== undefined) return snapshot.rawOutput;
  return snapshot.content;
}
