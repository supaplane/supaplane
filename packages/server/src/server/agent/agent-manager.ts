import { randomUUID, randomBytes } from "node:crypto";

import type { Logger } from "pino";
import {
  AgentError,
  type AgentEvent,
  MediaPostSchema,
  type MediaPost,
  type MessageFinal,
  type ProviderMode,
  type ProviderModel,
  type SessionState,
} from "@echohello/protocol";

import type {
  AgentClient,
  AppLauncher,
  AgentEventSink,
  AgentSession,
  PermissionDecision,
  PersistenceHandle,
  SessionScopedEvent,
} from "./agent-sdk-types.js";
import { AppHost } from "./app-host.js";
import type { HandleStore } from "./handle-store.js";

export interface AgentManagerOptions {
  apps?: AppHost;
  handleStore: HandleStore;
  logger: Logger;
}

interface ManagedSession {
  cwd: string;
  current: MessageFinal[];
  saved: MessageFinal[];
  writes: Promise<void>;
  state: SessionState;
  session: AgentSession;
  handle: PersistenceHandle;
}

export interface StartSessionArgs {
  workspaceId: string;
  cwd: string;
  providerId: string;
  modelId?: string;
  modeId?: string;
  initialPrompt?: string;
}

export interface ResumeSessionArgs {
  workspaceId: string;
  cwd: string;
  handle: PersistenceHandle;
  overrides?: {
    modelId?: string | undefined;
    modeId?: string | undefined;
  };
}

/**
 * Owns agent session lifecycle: provider registry, Supaplane-side session ids,
 * event stamping/forwarding, status bookkeeping, and handle persistence.
 *
 * Wire events out via `onAgentEvent` / `onSessionState` (set by the daemon
 * before any session can be created).
 */
export class AgentManager {
  readonly #providers = new Map<string, AgentClient>();
  readonly #sessions = new Map<string, ManagedSession>();
  readonly #handleStore: HandleStore;
  readonly #logger: Logger;

  onAgentEvent: ((event: AgentEvent) => void) | undefined;
  onSessionState: ((state: SessionState) => void) | undefined;

  readonly apps: AppHost;
  constructor(options: AgentManagerOptions) {
    this.apps = options.apps ?? new AppHost([]);
    this.#handleStore = options.handleStore;
    this.#logger = options.logger.child({ module: "agent-manager" });
  }

  registerProvider(client: AgentClient): void {
    if (this.#providers.has(client.providerId)) {
      throw new AgentError({
        code: "conflict",
        message: `Provider already registered: ${client.providerId}`,
      });
    }
    this.#providers.set(client.providerId, client);
  }

  providerIds(): string[] {
    return [...this.#providers.keys()];
  }

  getProvider(providerId: string): AgentClient {
    const provider = this.#providers.get(providerId);
    if (!provider) {
      throw new AgentError({
        code: "provider_unavailable",
        message: `Unknown provider: ${providerId}`,
      });
    }
    return provider;
  }

  listModels(providerId: string): Promise<ProviderModel[]> {
    return this.getProvider(providerId).listModels();
  }

  listModes(providerId: string): Promise<ProviderMode[]> {
    return this.getProvider(providerId).listModes();
  }

  async getDiagnostic(providerId: string): Promise<{ diagnostic: string }> {
    const provider = this.getProvider(providerId);
    if (!provider.getDiagnostic) {
      return { diagnostic: "no diagnostic available" };
    }
    return provider.getDiagnostic();
  }

  async startSession(args: StartSessionArgs): Promise<SessionState> {
    const provider = this.getProvider(args.providerId);
    const sessionId = newSessionId();
    const emit = this.#makeSink(sessionId);

    const { session, handle } = await provider.createSession(
      {
        apps: this.#launcher(sessionId, emit),
        cwd: args.cwd,
        postMedia: this.#poster(sessionId, emit),
        ...(args.modelId !== undefined ? { modelId: args.modelId } : {}),
        ...(args.modeId !== undefined ? { modeId: args.modeId } : {}),
      },
      emit,
    );

    const now = Date.now();
    const state: SessionState = {
      sessionId,
      workspaceId: args.workspaceId,
      providerId: args.providerId,
      ...(args.modelId !== undefined ? { modelId: args.modelId } : {}),
      ...(args.modeId !== undefined ? { modeId: args.modeId } : {}),
      ...(session.steer !== undefined ? { canSteer: true } : {}),
      status: "idle",
      startedAt: now,
      updatedAt: now,
      forkCount: 0,
    };
    this.#sessions.set(sessionId, {
      state,
      session,
      handle,
      cwd: args.cwd,
      current: [],
      saved: [],
      writes: Promise.resolve(),
    });
    await this.#persistHandle(args.cwd, handle);
    const managed = this.#requireSession(sessionId);
    this.#emitSessionState(managed);

    if (args.initialPrompt !== undefined && args.initialPrompt.length > 0) {
      void this.send(sessionId, args.initialPrompt).catch((err: unknown) => {
        this.#logger.warn({ err, sessionId }, "initial prompt failed");
      });
    }
    return this.#publicState(managed);
  }

  async resumeSession(args: ResumeSessionArgs): Promise<SessionState> {
    const provider = this.getProvider(args.handle.provider);
    const sessionId = newSessionId();
    const emit = this.#makeSink(sessionId);

    const stored = await this.#handleStore
      .load(args.cwd, args.handle.provider, args.handle.sessionId)
      .catch(() => null);
    const metadata = { ...stored?.metadata, ...args.handle.metadata };

    const { session, handle } = await provider.resumeSession(
      {
        handle: {
          provider: args.handle.provider,
          sessionId: args.handle.sessionId,
          ...(metadata !== undefined && Object.keys(metadata).length > 0 ? { metadata } : {}),
        },
        apps: this.#launcher(sessionId, emit),
        cwd: args.cwd,
        postMedia: this.#poster(sessionId, emit),
        ...(args.overrides !== undefined ? { overrides: args.overrides } : {}),
      },
      emit,
    );

    const now = Date.now();
    const state: SessionState = {
      sessionId,
      workspaceId: args.workspaceId,
      providerId: args.handle.provider,
      ...(args.overrides?.modelId !== undefined ? { modelId: args.overrides.modelId } : {}),
      ...(args.overrides?.modeId !== undefined ? { modeId: args.overrides.modeId } : {}),
      ...(session.steer !== undefined ? { canSteer: true } : {}),
      status: "idle",
      startedAt: now,
      updatedAt: now,
      forkCount: 0,
    };
    const saved = await this.#handleStore
      .loadReply(args.cwd, args.handle, sessionId)
      .catch(() => []);
    this.#sessions.set(sessionId, {
      state,
      session,
      handle,
      cwd: args.cwd,
      current: [],
      saved,
      writes: Promise.resolve(),
    });
    await this.#persistHandle(args.cwd, handle);
    const managed = this.#requireSession(sessionId);
    this.#emitSessionState(managed);
    for (const event of saved) this.onAgentEvent?.(event);
    return this.#publicState(managed);
  }

  async send(sessionId: string, prompt: string, attachments?: unknown[]): Promise<void> {
    const managed = this.#requireSession(sessionId);
    this.#setStatus(sessionId, "running");
    try {
      await managed.session.send(prompt, attachments);
    } catch (err) {
      this.#setStatus(sessionId, "error");
      throw err;
    }
  }

  async abort(sessionId: string): Promise<void> {
    const managed = this.#requireSession(sessionId);
    await managed.session.abort();
    this.#setStatus(sessionId, "idle");
  }

  async steer(sessionId: string, prompt: string): Promise<void> {
    const managed = this.#requireSession(sessionId);
    if (!managed.session.steer) {
      throw new AgentError({
        code: "bad_request",
        message: "This provider does not support steering",
      });
    }
    await managed.session.steer(prompt);
  }

  /**
   * Deliver `permission.resolve` to the session that is holding `requestId`.
   * Request ids are unique per interactive ACP session.
   */
  resolvePermission(requestId: string, decision: PermissionDecision): void {
    for (const managed of this.#sessions.values()) {
      if (managed.session.resolvePermission === undefined) continue;
      const result = managed.session.resolvePermission(requestId, decision);
      if (result === "resolved") {
        this.#emitSessionState(managed);
        return;
      }
    }
    throw new AgentError({
      code: "not_found",
      message: `Unknown permission request: ${requestId}`,
    });
  }

  async disposeSession(sessionId: string): Promise<void> {
    const managed = this.#sessions.get(sessionId);
    if (!managed) return;
    this.#sessions.delete(sessionId);
    await this.apps.dispose(sessionId);
    await managed.writes;
    await managed.session.dispose().catch((err: unknown) => {
      this.#logger.warn({ err, sessionId }, "session dispose failed");
    });
  }

  async disposeAll(): Promise<void> {
    const ids = [...this.#sessions.keys()];
    await Promise.all(ids.map((id) => this.disposeSession(id)));
  }

  getSession(sessionId: string): SessionState | undefined {
    const managed = this.#sessions.get(sessionId);
    return managed === undefined ? undefined : this.#publicState(managed);
  }

  listSessions(workspaceId?: string): SessionState[] {
    const all = [...this.#sessions.values()].map((managed) => this.#publicState(managed));
    return workspaceId === undefined ? all : all.filter((s) => s.workspaceId === workspaceId);
  }

  mediaStore(sessionId: string) {
    const { cwd, handle } = this.#requireSession(sessionId);
    return this.#handleStore.media(cwd, handle);
  }
  #poster(sessionId: string, emit: AgentEventSink) {
    return async (input: MediaPost) => {
      const post = MediaPostSchema.parse(input);
      const media = await this.mediaStore(sessionId).post(post);
      if (this.#sessions.has(sessionId))
        emit({
          type: "message.final",
          ts: Date.now(),
          partId: "media:" + randomUUID(),
          media,
          text: post.caption ?? media.map((m) => m.alt).join(" · "),
        });
    };
  }
  visualReply(sessionId: string) {
    const managed = this.#requireSession(sessionId);
    return managed.current.some(isVisual) ? managed.current : managed.saved;
  }
  async #saveReply(managed: ManagedSession, reply: MessageFinal[]) {
    try {
      await managed.writes;
      await this.#handleStore.saveReply(managed.cwd, managed.handle, reply);
    } catch (err) {
      this.#logger.warn({ err }, "Could not save visual reply");
    }
  }
  #launcher(sessionId: string, emit: AgentEventSink): AppLauncher {
    return {
      servers: this.apps.servers,
      open: async (input) => {
        this.#requireSession(sessionId);
        const app = await this.apps.open(sessionId, input);
        if (!this.#sessions.has(sessionId)) {
          await this.apps.dispose(sessionId);
          return;
        }
        emit({
          type: "message.final",
          ts: Date.now(),
          partId: "app:" + app.id,
          app,
          text: app.server + " · " + app.entry,
        });
      },
    };
  }
  #makeSink(sessionId: string): AgentEventSink {
    return (event: SessionScopedEvent) => {
      const stamped = { ...event, sessionId } as AgentEvent;
      const managed = this.#sessions.get(sessionId);
      if (managed && stamped.type === "message.final") {
        const parts = managed.current;
        const index = parts.findIndex((e) => e.partId === stamped.partId);
        if (index < 0) parts.push(stamped);
        else parts[index] = stamped;
        while (parts.length > 128 || Buffer.byteLength(JSON.stringify(parts)) > 655360)
          parts.shift();
      }
      if (stamped.type === "status") {
        this.#setStatus(sessionId, stamped.status);
      } else if (stamped.type === "error") {
        this.#setStatus(sessionId, "error");
      }
      this.onAgentEvent?.(stamped);
    };
  }

  #setStatus(sessionId: string, status: SessionState["status"]): void {
    const managed = this.#sessions.get(sessionId);
    if (!managed) return;
    if (status === "idle" || status === "error") {
      if (managed.current.some(isVisual)) {
        managed.saved = managed.current;
        managed.writes = this.#saveReply(managed, managed.saved);
      }
      managed.current = [];
    }
    if (managed.state.status === status) {
      if (status === "waiting") this.#emitSessionState(managed);
      return;
    }
    managed.state = { ...managed.state, status, updatedAt: Date.now() };
    this.#emitSessionState(managed);
  }

  #requireSession(sessionId: string): ManagedSession {
    const managed = this.#sessions.get(sessionId);
    if (!managed) {
      throw new AgentError({ code: "not_found", message: `Unknown session: ${sessionId}` });
    }
    return managed;
  }

  async #persistHandle(cwd: string, handle: PersistenceHandle): Promise<void> {
    try {
      await this.#handleStore.save(cwd, handle);
    } catch (err) {
      this.#logger.warn({ err, cwd }, "failed to persist session handle");
    }
  }

  #publicState(managed: ManagedSession): SessionState {
    const requests = managed.session.listPendingPermissions?.() ?? [];
    const pending = requests[0];
    if (pending === undefined) return managed.state;
    return {
      ...managed.state,
      pendingPermissionCount: requests.length,
      pendingPermission: {
        requestId: pending.requestId,
        reason: pending.reason,
        payload: pending.payload,
        ts: pending.ts,
      },
    };
  }

  #emitSessionState(managed: ManagedSession): void {
    this.onSessionState?.(this.#publicState(managed));
  }
}

const SESSION_ID_BYTES = 9;

function isVisual(part: MessageFinal): boolean {
  return !!part.render || "media" in part || "app" in part;
}

function newSessionId(): string {
  return `ses_${randomBytes(SESSION_ID_BYTES).toString("base64url")}`;
}
