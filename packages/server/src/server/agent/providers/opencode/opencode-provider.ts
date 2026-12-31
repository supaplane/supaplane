import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";

import { createOpencode, type Config, type OpencodeClient } from "@opencode-ai/sdk";
import { ProviderError, type ProviderModel, type ProviderMode } from "@echohello/protocol";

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
import { OpenCodeToolCallMapper } from "./tool-call-mapper.js";
import { sanitizedSessionEnv } from "../../session-policy-gate.js";

const OPENCODE_MODES: ProviderMode[] = [
  { id: "build", label: "Build", isUnattended: false, features: [] },
  { id: "plan", label: "Plan", isUnattended: false, features: ["read-only"] },
];

export interface OpenCodeAgentClientOptions {
  /** Override the provider id (used by config overlays that alias the provider). */
  id?: string;
  /** Binary used for diagnostics (the SDK spawns its own server). */
  command?: string[];
  /** Injectable server launcher, used by provider tests. */
  createOpencode?: typeof createOpencode;
}

interface SessionSubscriber {
  emit: AgentEventSink;
  mapper: OpenCodeToolCallMapper;
  modelId?: string;
  modeId?: string;
  serverKey: string;
}

interface OpencodeServer {
  client: OpencodeClient;
  close: () => void;
  eventPumpStarted: boolean;
  sessionIds: Set<string>;
}

/**
 * OpenCode provider (`@opencode-ai/sdk`). Lazily spawns `opencode serve`
 * instances keyed by session env/config so per-session capability tokens and
 * MCP bridges never bleed across sessions. Events stream over each server's SSE
 * subscription and are routed to per-session sinks by session id.
 */
export class OpenCodeAgentClient implements AgentClient {
  readonly providerId: string;
  readonly #command: string[];
  readonly #createOpencode: typeof createOpencode;

  readonly #servers = new Map<string, OpencodeServer>();
  readonly #pendingServers = new Map<string, Promise<OpencodeServer>>();
  readonly #subscribers = new Map<string, SessionSubscriber>();

  constructor(options: OpenCodeAgentClientOptions = {}) {
    this.providerId = options.id ?? "opencode";
    this.#command = options.command ?? ["opencode"];
    this.#createOpencode = options.createOpencode ?? createOpencode;
  }

  async createSession(args: CreateSessionArgs, emit: AgentEventSink): Promise<AgentSessionHandle> {
    const serverKey = sessionServerKey(args.env, args.coordinationTools, args.policy);
    const client = await this.#ensureClient(serverKey, args.env, args.policy);
    const reservation = this.#reserve(serverKey);
    try {
      const created = await client.session.create({ query: { directory: args.cwd } });
      const sessionId = created.data?.id;
      if (sessionId === undefined) {
        throw new ProviderError({ message: "opencode did not return a session id" });
      }
      const effectiveModeId = isRestrictedPolicy(args.policy) ? "plan" : args.modeId;
      this.#subscribe(sessionId, emit, serverKey, args.modelId, effectiveModeId);
      return {
        session: this.#makeSession(sessionId, emit),
        handle: {
          provider: this.providerId,
          sessionId,
          metadata: {
            cwd: args.cwd,
            ...(args.modelId !== undefined ? { modelId: args.modelId } : {}),
            ...(effectiveModeId !== undefined ? { modeId: effectiveModeId } : {}),
          },
        },
      };
    } finally {
      this.#releaseReservation(serverKey, reservation);
    }
  }

  async resumeSession(args: ResumeSessionArgs, emit: AgentEventSink): Promise<AgentSessionHandle> {
    const serverKey = sessionServerKey(args.env, args.coordinationTools, args.policy);
    const client = await this.#ensureClient(serverKey, args.env, args.policy);
    const reservation = this.#reserve(serverKey);
    try {
      const existing = await client.session.get({
        path: { id: args.handle.sessionId },
        query: { directory: args.cwd },
      });
      if (existing.data === undefined) {
        throw new ProviderError({
          code: "not_found",
          message: `opencode session not found: ${args.handle.sessionId}`,
        });
      }
      const effectiveModeId = isRestrictedPolicy(args.policy)
        ? "plan"
        : (args.overrides?.modeId ??
          (typeof args.handle.metadata?.modeId === "string"
            ? args.handle.metadata.modeId
            : undefined));
      this.#subscribe(
        args.handle.sessionId,
        emit,
        serverKey,
        typeof args.handle.metadata?.modelId === "string"
          ? args.handle.metadata.modelId
          : undefined,
        effectiveModeId,
      );
      return {
        session: this.#makeSession(args.handle.sessionId, emit),
        handle: args.handle,
      };
    } finally {
      this.#releaseReservation(serverKey, reservation);
    }
  }

  #reserve(serverKey: string): string {
    const reservation = `pending:${randomUUID()}`;
    this.#servers.get(serverKey)?.sessionIds.add(reservation);
    return reservation;
  }

  #releaseReservation(serverKey: string, reservation: string): void {
    const server = this.#servers.get(serverKey);
    if (server === undefined) return;
    server.sessionIds.delete(reservation);
    if (serverKey !== "" && server.sessionIds.size === 0) {
      this.#servers.delete(serverKey);
      server.close();
    }
  }

  async listModels(): Promise<ProviderModel[]> {
    try {
      const client = await this.#ensureClient("");
      const response = await client.provider.list();
      const providers = response.data?.all ?? [];
      return providers.flatMap((provider) =>
        Object.entries(provider.models).map(([modelId, model]) => ({
          id: `${provider.id}/${modelId}`,
          label: model.name ?? modelId,
          reasoning: model.reasoning,
          vision: model.modalities?.input.includes("image") === true,
        })),
      );
    } catch {
      return [];
    }
  }

  listModes(): Promise<ProviderMode[]> {
    return Promise.resolve(OPENCODE_MODES);
  }

  async listImportableSessions(): Promise<ImportableSession[]> {
    try {
      const client = await this.#ensureClient("");
      const response = await client.session.list();
      return (response.data ?? []).map((s) => ({
        sessionId: s.id,
        ...(s.title !== undefined && s.title.length > 0 ? { title: s.title } : {}),
        ...(s.directory !== undefined ? { cwd: s.directory } : {}),
        updatedAt: s.time.updated,
      }));
    } catch {
      return [];
    }
  }

  async getDiagnostic(): Promise<{ diagnostic: string }> {
    const [bin, ...baseArgs] = this.#command;
    if (bin === undefined) {
      throw new ProviderError({ message: "opencode provider has no command configured" });
    }
    return new Promise((resolvePromise, rejectPromise) => {
      execFile(bin, [...baseArgs, "--version"], { timeout: 5000 }, (err, stdout, stderr) => {
        if (err) {
          rejectPromise(
            new ProviderError({
              code: "provider_unavailable",
              message: `opencode CLI unavailable: ${stderr || err.message}`,
              cause: err,
            }),
          );
          return;
        }
        resolvePromise({ diagnostic: `opencode ${stdout.trim()}` });
      });
    });
  }

  async dispose(): Promise<void> {
    this.#subscribers.clear();
    for (const server of this.#servers.values()) server.close();
    this.#servers.clear();
  }

  #subscribe(
    sessionId: string,
    emit: AgentEventSink,
    serverKey: string,
    modelId?: string,
    modeId?: string,
  ): void {
    const previous = this.#subscribers.get(sessionId);
    if (previous !== undefined && previous.serverKey !== serverKey) {
      this.#releaseSubscriber(sessionId);
    }
    this.#servers.get(serverKey)?.sessionIds.add(sessionId);
    this.#subscribers.set(sessionId, {
      emit,
      mapper: new OpenCodeToolCallMapper(),
      serverKey,
      ...(modelId !== undefined ? { modelId } : {}),
      ...(modeId !== undefined ? { modeId } : {}),
    });
  }

  #releaseSubscriber(sessionId: string): void {
    const subscriber = this.#subscribers.get(sessionId);
    if (subscriber === undefined) return;
    this.#subscribers.delete(sessionId);
    const server = this.#servers.get(subscriber.serverKey);
    server?.sessionIds.delete(sessionId);
    if (subscriber.serverKey !== "" && server?.sessionIds.size === 0) {
      server.close();
      this.#servers.delete(subscriber.serverKey);
    }
  }

  #makeSession(sessionId: string, emit: AgentEventSink): AgentSession {
    const requireClient = (): OpencodeClient => {
      const key = this.#subscribers.get(sessionId)?.serverKey ?? "";
      const server = this.#servers.get(key);
      if (server === undefined) {
        throw new ProviderError({ message: "opencode server is not running" });
      }
      return server.client;
    };
    return {
      send: async (prompt: string, attachments?: unknown[]): Promise<void> => {
        void attachments;
        const subscriber = this.#subscribers.get(sessionId);
        const model = parseModelId(subscriber?.modelId);
        const agent = subscriber?.modeId === "plan" ? "plan" : undefined;
        await requireClient().session.promptAsync({
          path: { id: sessionId },
          body: {
            parts: [{ type: "text", text: prompt }],
            ...(model !== undefined ? { model } : {}),
            ...(agent !== undefined ? { agent } : {}),
          },
        });
      },
      abort: async (): Promise<void> => {
        await requireClient().session.abort({ path: { id: sessionId } });
        emit({ type: "status", status: "idle", ts: Date.now() });
      },
      dispose: (): Promise<void> => {
        this.#releaseSubscriber(sessionId);
        return Promise.resolve();
      },
    };
  }

  async #ensureClient(
    serverKey: string,
    env?: Record<string, string>,
    policy?: CreateSessionArgs["policy"],
  ): Promise<OpencodeClient> {
    const existing = this.#servers.get(serverKey);
    if (existing !== undefined) return existing.client;
    const pending = this.#pendingServers.get(serverKey);
    const starting = pending ?? this.#startServer(env, policy);
    if (pending === undefined) this.#pendingServers.set(serverKey, starting);
    try {
      const entry = await starting;
      if (!this.#servers.has(serverKey)) {
        this.#servers.set(serverKey, entry);
        this.#startEventPump(entry);
      }
      return entry.client;
    } catch (err) {
      throw new ProviderError({
        code: "provider_unavailable",
        message: "failed to start opencode server",
        cause: err,
      });
    } finally {
      if (this.#pendingServers.get(serverKey) === starting) {
        this.#pendingServers.delete(serverKey);
      }
    }
  }

  async #startServer(
    env?: Record<string, string>,
    policy?: CreateSessionArgs["policy"],
  ): Promise<OpencodeServer> {
    const config = buildOpencodeConfig({ env, policy });
    // The SDK copies process.env synchronously when it spawns the server.
    const { client, server } = await withSpawnEnv(sanitizedSessionEnv(process.env, env), () =>
      this.#createOpencode({ hostname: "127.0.0.1", ...(config ? { config } : {}) }),
    );
    return {
      client,
      close: () => server.close(),
      eventPumpStarted: false,
      sessionIds: new Set(),
    };
  }

  #startEventPump(server: OpencodeServer): void {
    if (server.eventPumpStarted) return;
    server.eventPumpStarted = true;
    void (async (): Promise<void> => {
      try {
        const { stream } = await server.client.event.subscribe();
        for await (const event of stream) {
          const sessionId = eventSessionId(event);
          if (sessionId === undefined) continue;
          const subscriber = this.#subscribers.get(sessionId);
          if (subscriber === undefined) continue;
          for (const mapped of subscriber.mapper.map(event)) {
            subscriber.emit(mapped);
          }
        }
      } catch {
        // Server closed or stream dropped; sessions surface errors on next send.
      }
    })();
  }
}

function sessionServerKey(
  env?: Record<string, string>,
  bridge?: CoordinationToolBridge,
  policy?: CreateSessionArgs["policy"],
): string {
  if (env === undefined && bridge === undefined && policy === undefined) return "";
  return JSON.stringify({
    env,
    role: bridge?.role,
    allowedRpcs: bridge?.allowedRpcs,
    executionMode: policy?.executionMode,
    allowShell: policy?.allowShell,
    allowFileEdits: policy?.allowFileEdits,
  });
}

function isRestrictedPolicy(policy: CreateSessionArgs["policy"] | undefined): boolean {
  return (
    policy !== undefined &&
    (policy.executionMode !== "read_write" || !policy.allowShell || !policy.allowFileEdits)
  );
}

function withSpawnEnv<T>(env: Record<string, string>, spawn: () => T): T {
  const saved: Record<string, string | undefined> = {};
  for (const key of Object.keys(process.env)) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
  Object.assign(process.env, env);
  try {
    return spawn();
  } finally {
    for (const key of Object.keys(process.env)) delete process.env[key];
    for (const [key, value] of Object.entries(saved)) {
      if (value !== undefined) process.env[key] = value;
    }
  }
}

function buildOpencodeConfig(input: {
  env?: Record<string, string> | undefined;
  policy?: CreateSessionArgs["policy"] | undefined;
}): Config | undefined {
  const mcp = coordinationMcpConfig(input.env);
  const restricted = isRestrictedPolicy(input.policy);
  if (mcp === undefined && !restricted) return undefined;
  return {
    ...(mcp !== undefined ? { mcp } : {}),
    ...(restricted
      ? {
          agent: {
            plan: {
              permission: { edit: "deny", bash: "deny", external_directory: "deny" },
              tools: { edit: false, write: false, patch: false, bash: false },
            },
          },
        }
      : {}),
  };
}

function coordinationMcpConfig(env?: Record<string, string>): Config["mcp"] | undefined {
  const token = env?.SUPAPLANE_CAPABILITY_TOKEN;
  const url = coordinationMcpUrl(env);
  if (token === undefined || url === undefined) return undefined;
  return {
    supaplane_coordination: {
      type: "remote",
      url,
      headers: { authorization: `Bearer ${token}` },
      oauth: false,
    },
  };
}

function coordinationMcpUrl(env?: Record<string, string>): string | undefined {
  const direct = env?.SUPAPLANE_MCP_URL;
  if (direct !== undefined && direct.length > 0) return direct;
  const rpc = env?.SUPAPLANE_COORDINATION_URL;
  if (rpc !== undefined && rpc.length > 0) return rpc.replace(/\/rpc\/?$/u, "/mcp");
  return undefined;
}

function parseModelId(
  modelId: string | undefined,
): { providerID: string; modelID: string } | undefined {
  if (modelId === undefined) return undefined;
  const slash = modelId.indexOf("/");
  if (slash <= 0) return undefined;
  return { providerID: modelId.slice(0, slash), modelID: modelId.slice(slash + 1) };
}

function eventSessionId(event: {
  type: string;
  properties: Record<string, unknown>;
}): string | undefined {
  const props = event.properties;
  if (typeof props.sessionID === "string") return props.sessionID;
  const part = props.part;
  if (typeof part === "object" && part !== null) {
    const id = (part as Record<string, unknown>).sessionID;
    if (typeof id === "string") return id;
  }
  return undefined;
}
