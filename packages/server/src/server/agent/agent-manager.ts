import { createHash, randomUUID, randomBytes } from "node:crypto";
import { realpathSync, statSync } from "node:fs";

import type { Logger } from "pino";
import {
  AgentError,
  type AgentEvent,
  MediaPostSchema,
  type MediaPost,
  type MessageFinal,
  type ProviderMode,
  type ProviderModel,
  type ScheduledTask,
  type SessionOwnership,
  type SessionPolicy,
  type SessionRole,
  type SessionState,
  type SessionStatus,
  type WorkerReport,
} from "@echohello/protocol";

import type {
  AgentClient,
  AgentEventSink,
  AgentSession,
  AppLauncher,
  CoordinationToolBridge,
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
  /** Snapshot `git status --porcelain` for Layer-3 read-only dirty-tree assertions. */
  readDirtyTree?: (cwd: string) => Promise<string | null>;
}

interface ManagedSession {
  cwd: string;
  current: MessageFinal[];
  saved: MessageFinal[];
  writes: Promise<void>;
  state: SessionState;
  session: AgentSession;
  handle: PersistenceHandle;
  persisted?: boolean;
  preTurnDirtyTree: string | null | undefined;
  pendingContextPreamble?: string;
}

export interface SessionCoordinationMeta {
  sessionId?: string;
  projectId?: string;
  role?: SessionRole;
  parentSessionId?: string | null;
  coordinatorSessionId?: string | null;
  targetSessionId?: string | null;
  title?: string;
  summary?: string;
  ownership?: SessionOwnership;
  policy?: SessionPolicy;
  latestReport?: WorkerReport;
  ephemeral?: boolean;
  env?: Record<string, string>;
  coordinationTools?: CoordinationToolBridge;
}

type RestartTarget = NonNullable<ScheduledTask["restartTarget"]>;
type Identity = Pick<SessionState, "sessionId" | "workspaceId" | "providerId"> & { cwd: string };

function fingerprint(t: Identity, handle: PersistenceHandle): string | undefined {
  if (handle.provider !== t.providerId || handle.metadata?.cwd !== t.cwd) return;
  try {
    const dir = statSync(t.cwd, { bigint: true });
    if (!dir.isDirectory()) return;
    // HandleStore's sanitized directory name alone cannot distinguish all paths.
    return createHash("sha256")
      .update(
        JSON.stringify([
          t.sessionId,
          t.workspaceId,
          t.providerId,
          t.cwd,
          realpathSync(t.cwd),
          String(dir.dev),
          String(dir.ino),
          String(dir.birthtimeNs),
          handle,
        ]),
      )
      .digest("hex");
  } catch {
    return;
  }
}

export interface StartSessionArgs extends SessionCoordinationMeta {
  workspaceId: string;
  cwd: string;
  providerId: string;
  modelId?: string;
  modeId?: string;
  initialPrompt?: string;
  contextPreamble?: string;
}

export interface ResumeSessionArgs extends SessionCoordinationMeta {
  workspaceId: string;
  cwd: string;
  handle: PersistenceHandle;
  contextPreamble?: string;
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
  readonly #readDirtyTree: ((cwd: string) => Promise<string | null>) | undefined;
  readonly #guardrailChecks = new Set<Promise<void>>();
  readonly #resuming = new Set<string>();

  onAgentEvent: ((event: AgentEvent) => void) | undefined;
  onSessionState: ((state: SessionState) => void) | undefined;
  onPrompt: ((sessionId: string, prompt: string) => void) | undefined;
  onStatusChange:
    | ((sessionId: string, previous: SessionStatus, next: SessionStatus) => void)
    | undefined;
  onGuardrailViolation: ((sessionId: string, reason: string) => void) | undefined;

  readonly apps: AppHost;
  constructor(options: AgentManagerOptions) {
    this.apps = options.apps ?? new AppHost([]);
    this.#handleStore = options.handleStore;
    this.#logger = options.logger.child({ module: "agent-manager" });
    this.#readDirtyTree = options.readDirtyTree;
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
    const sessionId = args.sessionId ?? newSessionId();
    const emit = this.#makeSink(sessionId);

    const { session, handle } = await provider.createSession(
      {
        apps: this.#launcher(sessionId, emit),
        cwd: args.cwd,
        postMedia: this.#poster(sessionId, emit),
        ...(args.modelId !== undefined ? { modelId: args.modelId } : {}),
        ...(args.modeId !== undefined ? { modeId: args.modeId } : {}),
        ...(args.policy !== undefined ? { policy: args.policy } : {}),
        ...(args.env !== undefined ? { env: args.env } : {}),
        ...(args.coordinationTools !== undefined
          ? { coordinationTools: args.coordinationTools }
          : {}),
      },
      emit,
    );

    const now = Date.now();
    const state: SessionState = {
      sessionId,
      workspaceId: args.workspaceId,
      ...(args.projectId !== undefined ? { projectId: args.projectId } : {}),
      providerId: args.providerId,
      ...(args.modelId !== undefined ? { modelId: args.modelId } : {}),
      ...(args.modeId !== undefined ? { modeId: args.modeId } : {}),
      ...(args.role !== undefined ? { role: args.role } : {}),
      ...(session.steer !== undefined ? { canSteer: true } : {}),
      status: "idle",
      startedAt: now,
      updatedAt: now,
      ...(args.parentSessionId !== undefined ? { parentSessionId: args.parentSessionId } : {}),
      ...(args.coordinatorSessionId !== undefined
        ? { coordinatorSessionId: args.coordinatorSessionId }
        : {}),
      ...(args.targetSessionId !== undefined ? { targetSessionId: args.targetSessionId } : {}),
      forkCount: 0,
      ...(args.title !== undefined ? { title: args.title } : {}),
      ...(args.summary !== undefined ? { summary: args.summary } : {}),
      ...(args.ownership !== undefined ? { ownership: args.ownership } : {}),
      ...(args.policy !== undefined ? { policy: args.policy } : {}),
      ...(args.latestReport !== undefined ? { latestReport: args.latestReport } : {}),
      ...(args.ephemeral !== undefined ? { ephemeral: args.ephemeral } : {}),
    };
    this.#sessions.set(sessionId, {
      state,
      session,
      handle,
      cwd: args.cwd,
      current: [],
      saved: [],
      writes: Promise.resolve(),
      preTurnDirtyTree: undefined,
      ...(args.contextPreamble ? { pendingContextPreamble: args.contextPreamble } : {}),
    });
    const persisted = await this.#persistHandle(args.cwd, handle);
    const managed = this.#requireSession(sessionId);
    managed.persisted = persisted;
    this.#emitSessionState(managed);

    if (args.initialPrompt !== undefined && args.initialPrompt.length > 0) {
      void this.send(sessionId, args.initialPrompt).catch((err: unknown) => {
        this.#logger.warn({ err, sessionId }, "initial prompt failed");
      });
    }
    return this.#publicState(managed);
  }

  #hasAlias(provider: string, upstreamId: string, except?: string): boolean {
    return [...this.#sessions.values()].some(
      ({ state, handle }) =>
        state.sessionId !== except &&
        handle.provider === provider &&
        handle.sessionId === upstreamId,
    );
  }

  restartTarget(t: Identity): RestartTarget | undefined {
    const managed = this.#sessions.get(t.sessionId);
    if (
      !managed?.persisted ||
      managed.cwd !== t.cwd ||
      managed.state.workspaceId !== t.workspaceId ||
      managed.state.providerId !== t.providerId ||
      !["claude", "opencode"].includes(t.providerId) ||
      // Scheduled restore cannot reapply coordination roles, policies or tokens.
      (managed.state.role !== undefined && managed.state.role !== "standalone") ||
      managed.state.policy !== undefined
    )
      return;
    const upstreamId = managed.handle.sessionId;
    if (
      !/^[a-zA-Z0-9_-]{1,256}$/.test(upstreamId) ||
      this.#hasAlias(t.providerId, upstreamId, t.sessionId)
    )
      return;
    const digest = fingerprint(t, managed.handle);
    return digest ? { upstreamId, fingerprint: digest } : undefined;
  }

  async restoreScheduled(
    t: Identity,
    target: RestartTarget,
    current: () => boolean,
  ): Promise<boolean> {
    const { upstreamId } = target;
    if (!["claude", "opencode"].includes(t.providerId) || !/^ses_[\w-]{12}$/.test(t.sessionId))
      return false;
    const available = () =>
      current() && !this.#sessions.has(t.sessionId) && !this.#hasAlias(t.providerId, upstreamId);
    const handle = await this.#handleStore.load(t.cwd, t.providerId, upstreamId);
    if (!handle || fingerprint(t, handle) !== target.fingerprint || !available()) return false;
    // ACP creates a fresh conversation on resume. Require independent confirmation
    // from the provider's history before even attempting to open the session.
    const history = await this.getProvider(t.providerId).listImportableSessions();
    const matches = history.filter((entry) => entry.sessionId === upstreamId);
    if (matches.length !== 1 || matches[0]?.cwd !== t.cwd || !available()) return false;
    const { modelId, modeId } = handle.metadata ?? {};
    await this.#resume(
      {
        cwd: t.cwd,
        workspaceId: t.workspaceId,
        handle,
        overrides: {
          modelId: typeof modelId === "string" ? modelId : undefined,
          modeId: typeof modeId === "string" ? modeId : undefined,
        },
      },
      t.sessionId,
      (returned) => available() && fingerprint(t, returned) === target.fingerprint,
    );
    return true;
  }

  async resumeSession(args: ResumeSessionArgs): Promise<SessionState> {
    const stored = await this.#handleStore
      .load(args.cwd, args.handle.provider, args.handle.sessionId)
      .catch(() => null);
    const metadata = { ...stored?.metadata, ...args.handle.metadata };
    return this.#resume(
      {
        ...args,
        handle: {
          provider: args.handle.provider,
          sessionId: args.handle.sessionId,
          ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
        },
      },
      args.sessionId ?? newSessionId(),
    );
  }

  async #resume(
    args: ResumeSessionArgs,
    sessionId: string,
    verify?: (handle: PersistenceHandle) => boolean,
  ): Promise<SessionState> {
    if (this.#sessions.has(sessionId) || this.#resuming.has(sessionId)) {
      throw new AgentError({
        code: "conflict",
        message: `Session already exists: ${sessionId}`,
      });
    }
    this.#resuming.add(sessionId);
    try {
      return await this.#resumeOnce(args, sessionId, verify);
    } finally {
      this.#resuming.delete(sessionId);
    }
  }

  async #resumeOnce(
    args: ResumeSessionArgs,
    sessionId: string,
    verify?: (handle: PersistenceHandle) => boolean,
  ): Promise<SessionState> {
    const provider = this.getProvider(args.handle.provider);
    const sink = this.#makeSink(sessionId);
    let accepted = !verify;
    let unsafe = false;
    const emit: AgentEventSink = (event) => {
      if (accepted) sink(event);
      else if (
        event.type === "error" ||
        (event.type === "status" && !["idle", "done"].includes(event.status))
      )
        unsafe = true;
    };

    const { session, handle } = await provider.resumeSession(
      {
        handle: args.handle,
        apps: this.#launcher(sessionId, emit),
        cwd: args.cwd,
        postMedia: this.#poster(sessionId, emit),
        ...(args.policy !== undefined ? { policy: args.policy } : {}),
        ...(args.env !== undefined ? { env: args.env } : {}),
        ...(args.coordinationTools !== undefined
          ? { coordinationTools: args.coordinationTools }
          : {}),
        ...(args.overrides !== undefined ? { overrides: args.overrides } : {}),
      },
      emit,
    );

    const now = Date.now();
    const state: SessionState = {
      sessionId,
      workspaceId: args.workspaceId,
      ...(args.projectId !== undefined ? { projectId: args.projectId } : {}),
      providerId: args.handle.provider,
      ...(args.overrides?.modelId !== undefined ? { modelId: args.overrides.modelId } : {}),
      ...(args.overrides?.modeId !== undefined ? { modeId: args.overrides.modeId } : {}),
      ...(args.role !== undefined ? { role: args.role } : {}),
      ...(session.steer !== undefined ? { canSteer: true } : {}),
      status: "idle",
      startedAt: now,
      updatedAt: now,
      ...(args.parentSessionId !== undefined ? { parentSessionId: args.parentSessionId } : {}),
      ...(args.coordinatorSessionId !== undefined
        ? { coordinatorSessionId: args.coordinatorSessionId }
        : {}),
      ...(args.targetSessionId !== undefined ? { targetSessionId: args.targetSessionId } : {}),
      forkCount: 0,
      ...(args.title !== undefined ? { title: args.title } : {}),
      ...(args.summary !== undefined ? { summary: args.summary } : {}),
      ...(args.ownership !== undefined ? { ownership: args.ownership } : {}),
      ...(args.policy !== undefined ? { policy: args.policy } : {}),
      ...(args.latestReport !== undefined ? { latestReport: args.latestReport } : {}),
      ...(args.ephemeral !== undefined ? { ephemeral: args.ephemeral } : {}),
    };
    const saved = await this.#handleStore
      .loadReply(args.cwd, args.handle, sessionId)
      .catch(() => []);
    if (verify && (unsafe || !verify(handle))) {
      await session.dispose();
      throw new AgentError({
        code: "conflict",
        message: "Could not verify the scheduled session.",
      });
    }
    accepted = true;
    this.#sessions.set(sessionId, {
      state,
      session,
      handle,
      cwd: args.cwd,
      current: [],
      saved,
      writes: Promise.resolve(),
      preTurnDirtyTree: undefined,
      ...(args.contextPreamble ? { pendingContextPreamble: args.contextPreamble } : {}),
    });
    const persisted = verify ? true : await this.#persistHandle(args.cwd, handle);
    const managed = this.#requireSession(sessionId);
    managed.persisted = persisted;
    this.#emitSessionState(managed);
    for (const event of saved) this.onAgentEvent?.(event);
    return this.#publicState(managed);
  }

  async send(sessionId: string, prompt: string, attachments?: unknown[]): Promise<void> {
    const managed = this.#requireSession(sessionId);
    if (this.#requiresCleanTree(managed)) {
      await this.#capturePreTurnSnapshot(managed);
    } else {
      managed.preTurnDirtyTree = undefined;
    }
    this.#setStatus(sessionId, "running");
    try {
      this.onPrompt?.(sessionId, prompt);
      const preamble = managed.pendingContextPreamble;
      delete managed.pendingContextPreamble;
      const outgoing = preamble ? `${preamble}\n\n${prompt}`.trim() : prompt;
      await managed.session.send(outgoing, attachments);
      // If the provider completed synchronously or stayed non-running after send(), verify immediately.
      if (managed.preTurnDirtyTree !== undefined) {
        await this.#verifyCleanTurn(sessionId);
      }
    } catch (err) {
      if (managed.preTurnDirtyTree !== undefined) {
        await this.#verifyCleanTurn(sessionId).catch(() => undefined);
      }
      managed.preTurnDirtyTree = undefined;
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
    if (this.#requiresCleanTree(managed)) {
      await this.#capturePreTurnSnapshot(managed);
    } else {
      managed.preTurnDirtyTree = undefined;
    }
    try {
      await managed.session.steer(prompt);
      if (managed.preTurnDirtyTree !== undefined) {
        await this.#verifyCleanTurn(sessionId);
      }
    } catch (err) {
      if (managed.preTurnDirtyTree !== undefined) {
        await this.#verifyCleanTurn(sessionId).catch(() => undefined);
      }
      managed.preTurnDirtyTree = undefined;
      this.#setStatus(sessionId, "error");
      throw err;
    }
  }

  async #capturePreTurnSnapshot(managed: ManagedSession): Promise<void> {
    if (managed.preTurnDirtyTree !== undefined) return;
    const snapshot =
      this.#readDirtyTree === undefined
        ? null
        : await this.#readDirtyTree(managed.cwd).catch(() => null);
    if (snapshot === null) {
      managed.preTurnDirtyTree = undefined;
      throw new AgentError({
        code: "forbidden",
        message: "Restricted session cannot start: working tree state is unavailable",
      });
    }
    managed.preTurnDirtyTree = snapshot;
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
    await Promise.allSettled([...this.#guardrailChecks]);
    const ids = [...this.#sessions.keys()];
    await Promise.all(ids.map((id) => this.disposeSession(id)));
  }

  getSession(sessionId: string): SessionState | undefined {
    const managed = this.#sessions.get(sessionId);
    return managed === undefined ? undefined : this.#publicState(managed);
  }

  getManagedHandle(
    sessionId: string,
  ): { cwd: string; handle: PersistenceHandle; state: SessionState } | undefined {
    const managed = this.#sessions.get(sessionId);
    if (managed === undefined) return undefined;
    return {
      cwd: managed.cwd,
      handle: managed.handle,
      state: this.#publicState(managed),
    };
  }

  patchSessionState(
    sessionId: string,
    patch: Partial<Omit<SessionState, "sessionId" | "workspaceId" | "providerId" | "startedAt">>,
  ): SessionState | undefined {
    const managed = this.#sessions.get(sessionId);
    if (managed === undefined) return undefined;
    managed.state = {
      ...managed.state,
      ...patch,
      updatedAt: Date.now(),
    };
    this.#emitSessionState(managed);
    return this.#publicState(managed);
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
    const previous = managed.state.status;
    if (previous === status) {
      if (status === "waiting") this.#emitSessionState(managed);
      return;
    }
    managed.state = { ...managed.state, status, updatedAt: Date.now() };
    this.#emitSessionState(managed);
    if (
      (status === "idle" || status === "done" || status === "error") &&
      managed.preTurnDirtyTree !== undefined &&
      this.#requiresCleanTree(managed)
    ) {
      const check = this.#verifyCleanTurn(sessionId).finally(() => {
        this.#guardrailChecks.delete(check);
      });
      this.#guardrailChecks.add(check);
    }
    this.onStatusChange?.(sessionId, previous, status);
  }

  #requiresCleanTree(managed: ManagedSession): boolean {
    const mode = managed.state.policy?.executionMode;
    return mode === "coordination_only" || mode === "read_only";
  }

  async #verifyCleanTurn(sessionId: string): Promise<void> {
    const managed = this.#sessions.get(sessionId);
    if (!managed || managed.preTurnDirtyTree === undefined || this.#readDirtyTree === undefined) {
      return;
    }
    const before = managed.preTurnDirtyTree;
    const after = await this.#readDirtyTree(managed.cwd).catch(() => null);
    // Clear snapshot once the turn has settled (idle/done/error) or if a violation fired.
    // A failed post-turn read after a successful snapshot counts as a failed check.
    if (before !== null && after !== before) {
      managed.preTurnDirtyTree = undefined;
      const reason =
        "Read-only guardrail violation: unexpected working tree modifications detected";
      this.#logger.warn({ sessionId, cwd: managed.cwd }, reason);
      await managed.session.abort().catch(() => undefined);
      const errorEvent: AgentEvent = {
        type: "error",
        sessionId,
        code: "forbidden",
        message: reason,
        ts: Date.now(),
      };
      this.onAgentEvent?.(errorEvent);
      managed.state = { ...managed.state, status: "error", updatedAt: Date.now() };
      this.#emitSessionState(managed);
      this.onGuardrailViolation?.(sessionId, reason);
      return;
    }
    if (managed.state.status !== "running" && managed.state.status !== "waiting") {
      managed.preTurnDirtyTree = undefined;
    }
  }

  #requireSession(sessionId: string): ManagedSession {
    const managed = this.#sessions.get(sessionId);
    if (!managed) {
      throw new AgentError({ code: "not_found", message: `Unknown session: ${sessionId}` });
    }
    return managed;
  }

  async #persistHandle(cwd: string, handle: PersistenceHandle): Promise<boolean> {
    try {
      await this.#handleStore.save(cwd, handle);
      return true;
    } catch (err) {
      this.#logger.warn({ err, cwd }, "failed to persist session handle");
      return false;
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
