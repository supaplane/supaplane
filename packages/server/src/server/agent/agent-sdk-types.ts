import type {
  AgentEvent,
  ContextRpcName,
  CoordinationRpcName,
  MediaPost,
  ProviderMode,
  ProviderModel,
  SessionPolicy,
  SessionRole,
} from "@echohello/protocol";

/**
 * The seam between the daemon and agent runtimes (see docs/providers.md).
 * Each provider (claude, opencode, cursor-acp, ...) implements `AgentClient`;
 * the agent-manager owns session lifecycle on top of it.
 */

/**
 * Everything needed to resume an upstream session after a daemon restart.
 * Persisted per-session at `<supaplaneHome>/agents/<sanitized-cwd>/<session-id>.json`.
 */
export interface PersistenceHandle {
  /** Provider id, e.g. "claude". */
  provider: string;
  /** The upstream provider's own session id. */
  sessionId: string;
  /** cwd, model, modeId, thinkingOption, systemPrompt, ... */
  metadata?: Record<string, unknown> | undefined;
}

type DistributiveOmit<T, K extends keyof T> = T extends unknown ? Omit<T, K> : never;

/**
 * An `AgentEvent` without `sessionId`. Providers emit these; the agent-manager
 * stamps the Supaplane-side session id before broadcasting.
 */
export type SessionScopedEvent = DistributiveOmit<AgentEvent, "sessionId">;

export type AgentEventSink = (event: SessionScopedEvent) => void;

/** A client answer to `permission.resolve`. */
export type PermissionDecision = "allow" | "deny" | "always_allow";

/** Still-open interactive permission exposed for session.list hydration. */
export interface PendingPermissionInfo {
  requestId: string;
  reason: string;
  payload: unknown;
  ts: number;
}

/** A live agent session. Implementations wrap one upstream conversation. */
export interface AgentSession {
  /** Send a user prompt into the session. Resolves once accepted, not when the turn ends. */
  send(prompt: string, attachments?: unknown[]): Promise<void>;
  /** Deliver a follow-up using the provider's active-turn steering path. */
  steer?(prompt: string): Promise<void>;
  /** Interrupt the in-flight turn, if any. */
  abort(): Promise<void>;
  /** Tear down the underlying provider process/resources. */
  dispose(): Promise<void>;
  /**
   * Apply a client decision to a pending permission request owned by this session.
   * `absent` means the request id is not waiting here.
   */
  resolvePermission?(requestId: string, decision: PermissionDecision): "resolved" | "absent";
  /** Interactive ACP requests still held by this session's PermissionGate. */
  listPendingPermissions?(): readonly PendingPermissionInfo[];
}

export interface AgentSessionHandle {
  session: AgentSession;
  handle: PersistenceHandle;
}

export interface AppLauncher {
  servers: string[];
  open: (input: import("@echohello/protocol").AppOpen) => Promise<void>;
}

/** In-process coordination tool bridge bound to a session's capability token. */
export interface CoordinationToolBridge {
  readonly role: SessionRole;
  readonly allowedRpcs: readonly (CoordinationRpcName | ContextRpcName)[];
  invoke(rpc: CoordinationRpcName | ContextRpcName, args: unknown): Promise<unknown>;
}

export interface CreateSessionArgs {
  postMedia?: (input: MediaPost) => Promise<void>;
  cwd: string;
  apps?: AppLauncher;
  modelId?: string;
  modeId?: string;
  policy?: SessionPolicy;
  env?: Record<string, string>;
  coordinationTools?: CoordinationToolBridge;
  signal?: AbortSignal;
}

export interface ResumeSessionArgs {
  postMedia?: CreateSessionArgs["postMedia"];
  handle: PersistenceHandle;
  cwd: string;
  apps?: AppLauncher;
  policy?: SessionPolicy;
  env?: Record<string, string>;
  coordinationTools?: CoordinationToolBridge;
  overrides?: {
    modelId?: string | undefined;
    modeId?: string | undefined;
  };
}

export interface ImportableSession {
  sessionId: string;
  title?: string;
  cwd?: string;
  updatedAt: number;
}

export interface AgentClient {
  readonly providerId: string;
  createSession(args: CreateSessionArgs, emit: AgentEventSink): Promise<AgentSessionHandle>;
  resumeSession(args: ResumeSessionArgs, emit: AgentEventSink): Promise<AgentSessionHandle>;
  listModels(): Promise<ProviderModel[]>;
  listModes(): Promise<ProviderMode[]>;
  listImportableSessions(): Promise<ImportableSession[]>;
  getDiagnostic?(): Promise<{ diagnostic: string }>;
}
