import { McpAppSchema } from "./mcp-app.js";
import { z } from "zod";

import {
  ProjectStateSchema,
  SessionOwnershipSchema,
  SessionPolicySchema,
  SessionRoleSchema,
  WorkerReportSchema,
} from "./coordination.js";
import { ContextChangedEventSchema } from "./project-context.js";
import { ErrorCodeSchema } from "./errors.js";

/** Current wire-protocol version. Bump on breaking changes. */
export const SUPAPLANE_PROTOCOL_VERSION = 1 as const;

/**
 * Client identity types (mobile, web, desktop, cli, mcp).
 * Drives capability negotiation in the `hello` handshake.
 */
export const ClientTypeSchema = z.enum(["mobile", "web", "desktop", "cli", "mcp"]);
export type ClientType = z.infer<typeof ClientTypeSchema>;

export const ClientCapabilitiesSchema = z.object({
  reconnect: z.boolean().default(true),
  binaryFrames: z.boolean().default(true),
  compressedStreams: z.boolean().default(false),
  voiceInput: z.boolean().default(false),
  pushNotifications: z.boolean().default(false),
  webauthn: z.boolean().default(false),
  /**
   * Client parses the coordination-only server events (`project_state`,
   * `worker_report`). Defaults to `false` so an already-shipped v1 client that
   * never sends the flag is never handed an event kind it cannot parse.
   */
  coordinationEvents: z.boolean().default(false),
  /**
   * Client replays its topic subscriptions after every `hello`, so the daemon
   * may treat an empty subscription set as "scoped to nothing" instead of a
   * firehose. Defaults to `false` to preserve legacy firehose delivery.
   */
  topicSubscriptions: z.boolean().default(false),
});
export type ClientCapabilities = z.infer<typeof ClientCapabilitiesSchema>;

export const ServerCapabilitiesSchema = z.object({
  providers: z.array(z.string()).default([]),
  relay: z.boolean().default(false),
  worktrees: z.boolean().default(false),
  coordination: z.boolean().default(false),
  scheduling: z.boolean().default(false),
  voice: z.boolean().default(false),
  settingsSync: z.boolean().default(false),
  projectContext: z.boolean().default(false),
});
export type ServerCapabilities = z.infer<typeof ServerCapabilitiesSchema>;

/**
 * The `hello` handshake. First frame sent by the client after the WebSocket opens.
 * The server replies with a `hello_ack` carrying the server id and capabilities.
 */
export const HelloMessageSchema = z.object({
  type: z.literal("hello"),
  clientId: z.string().min(1),
  clientType: ClientTypeSchema,
  protocolVersion: z.literal(SUPAPLANE_PROTOCOL_VERSION),
  capabilities: ClientCapabilitiesSchema.default({}),
  authToken: z.string().optional(),
});
export type HelloMessage = z.infer<typeof HelloMessageSchema>;

export const HelloAckMessageSchema = z.object({
  type: z.literal("hello_ack"),
  serverId: z.string().min(1),
  serverVersion: z.string(),
  protocolVersion: z.literal(SUPAPLANE_PROTOCOL_VERSION),
  capabilities: ServerCapabilitiesSchema,
  daemon: z.object({
    label: z.string().optional(),
    startedAt: z.number().int(),
    platform: z.string(),
    arch: z.string(),
  }),
  pairing: z
    .object({
      serverPublicKeyFingerprint: z.string(),
      trusted: z.boolean(),
    })
    .optional(),
});
export type HelloAckMessage = z.infer<typeof HelloAckMessageSchema>;

/**
 * Server-pushed state for workspaces (the unit the agent operates on).
 */
export const WorkspaceKindSchema = z.enum(["local_checkout", "worktree", "directory"]);
export type WorkspaceKind = z.infer<typeof WorkspaceKindSchema>;

export const WorkspaceStateSchema = z.object({
  workspaceId: z.string().min(1),
  cwd: z.string(),
  kind: WorkspaceKindSchema.optional(),
  projectId: z.string().min(1).optional(),
  parentWorkspaceId: z.string().min(1).nullable().optional(),
  managedByDaemon: z.boolean().optional(),
  repoRemote: z.string().nullable().optional(),
  repoName: z.string().optional(),
  branch: z.string().optional(),
  dirty: z.boolean().default(false),
  lastCommit: z.string().optional(),
  freshness: z.enum(["active", "stale", "blocked", "done"]).default("stale"),
  activeSessionId: z.string().nullable().optional(),
  summary: z.string().optional(),
  updatedAt: z.number().int(),
});
export type WorkspaceState = z.infer<typeof WorkspaceStateSchema>;

export const WorkspaceChangesArgsSchema = z
  .object({
    workspaceId: z.string().min(1),
    path: z.string().min(1).max(4096).optional(),
  })
  .strict();
export type WorkspaceChangesArgs = z.infer<typeof WorkspaceChangesArgsSchema>;

export const WorkspaceChangesSchema = z.object({
  files: z.array(
    z.object({
      path: z.string(),
      untracked: z.boolean(),
      additions: z.number().int().nonnegative().nullable(),
      deletions: z.number().int().nonnegative().nullable(),
    }),
  ),
  truncated: z.boolean(),
  preview: z.object({ path: z.string(), diff: z.string() }).nullable(),
});
export type WorkspaceChanges = z.infer<typeof WorkspaceChangesSchema>;

/**
 * A single agent session (a chat/agent run scoped to a workspace).
 */
export const SessionStatusSchema = z.enum([
  "idle",
  "running",
  "waiting",
  "paused",
  "error",
  "done",
]);
export type SessionStatus = z.infer<typeof SessionStatusSchema>;

/**
 * Still-open interactive ACP permission, mirrored from the daemon's
 * PermissionGate so late-joining clients can hydrate without the live event.
 */
export const PendingPermissionSnapshotSchema = z.object({
  requestId: z.string().min(1),
  reason: z.string(),
  payload: z.unknown(),
  ts: z.number().int(),
});
export type PendingPermissionSnapshot = z.infer<typeof PendingPermissionSnapshotSchema>;

// A binding identifies a native conversation, even when two use the same provider.
export const ProviderBindingSummarySchema = z.object({
  bindingId: z.string().min(1),
  providerId: z.string().min(1),
  participating: z.boolean(),
  working: z.boolean(),
  approvals: z.number().int().nonnegative(),
  recoverable: z.boolean(),
});

export const SessionStateSchema = z.object({
  sessionId: z.string().min(1),
  workspaceId: z.string().min(1),
  projectId: z.string().min(1).optional(),
  providerId: z.string(),
  modelId: z.string().optional(),
  modeId: z.string().optional(),
  role: SessionRoleSchema.optional(),
  status: SessionStatusSchema,
  canSteer: z.boolean().optional(),
  startedAt: z.number().int(),
  updatedAt: z.number().int(),
  parentSessionId: z.string().nullable().optional(),
  coordinatorSessionId: z.string().min(1).nullable().optional(),
  targetSessionId: z.string().min(1).nullable().optional(),
  forkCount: z.number().int().nonnegative().default(0),
  title: z.string().optional(),
  summary: z.string().optional(),
  ownership: SessionOwnershipSchema.optional(),
  policy: SessionPolicySchema.optional(),
  latestReport: WorkerReportSchema.optional(),
  ephemeral: z.boolean().optional(),
  pendingPermission: PendingPermissionSnapshotSchema.optional(),
  pendingPermissionCount: z.number().int().nonnegative().optional(),
  // Absent on single-provider daemons. A null selection routes to a new binding.
  providerActivity: z
    .object({
      selectedBindingId: z.string().min(1).nullable(),
      bindings: ProviderBindingSummarySchema.array(),
    })
    .optional(),
});
export type SessionState = z.infer<typeof SessionStateSchema>;

/**
 * Discriminated union of agent events streamed to subscribed clients.
 */
export const HtmlRenderSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    html: z
      .string()
      .trim()
      .min(1)
      .max(65536)
      .refine((value) => new TextEncoder().encode(value).length <= 65536, "Maximum 64 KiB"),
    fallback: z.string().trim().min(1).max(2000),
    height: z.number().int().min(80).max(2000).optional(),
  })
  .strict();
export type HtmlRender = z.infer<typeof HtmlRenderSchema>;

const MediaMimeSchema = z.enum([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "audio/wav",
  "video/mp4",
  "video/webm",
]);
const CaptionsSchema = z.string().startsWith("WEBVTT").max(8000).optional();
const AltSchema = z.string().trim().min(1).max(300);
export const MediaPostSchema = z
  .object({
    items: z
      .array(
        z
          .object({ path: z.string().min(1).max(1024), alt: AltSchema, captions: CaptionsSchema })
          .strict(),
      )
      .min(1)
      .max(4),
    caption: z.string().trim().min(1).max(1000).optional(),
  })
  .strict();
export type MediaPost = z.infer<typeof MediaPostSchema>;
export const MediaReadSchema = z
  .object({ sessionId: z.string().min(1), id: z.string().uuid() })
  .strict();
export const MediaDataSchema = z.object({
  base64: z.string().max(11184812),
  mime: MediaMimeSchema,
});
const MediaItemSchema = z.object({
  id: z.string().uuid(),
  mime: MediaMimeSchema,
  alt: AltSchema,
  captions: CaptionsSchema,
});
export type MediaItem = z.infer<typeof MediaItemSchema>;
export const MessageFinalSchema = z.object({
  app: McpAppSchema.optional(),
  type: z.literal("message.final"),
  render: HtmlRenderSchema.optional(),
  media: z.array(MediaItemSchema).min(1).max(4).optional(),
  sessionId: z.string(),
  partId: z.string(),
  text: z.string(),
  ts: z.number().int(),
});
export type MessageFinal = z.infer<typeof MessageFinalSchema>;
export const AgentEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("message.delta"),
    sessionId: z.string(),
    partId: z.string(),
    text: z.string(),
    reasoning: z.boolean().optional(),
    ts: z.number().int(),
  }),
  MessageFinalSchema,
  z.object({
    type: z.literal("tool.start"),
    sessionId: z.string(),
    toolCallId: z.string(),
    name: z.string(),
    input: z.unknown(),
    ts: z.number().int(),
  }),
  z.object({
    type: z.literal("tool.progress"),
    sessionId: z.string(),
    toolCallId: z.string(),
    progress: z.unknown(),
    ts: z.number().int(),
  }),
  z.object({
    type: z.literal("tool.result"),
    sessionId: z.string(),
    toolCallId: z.string(),
    output: z.unknown(),
    durationMs: z.number().int().nonnegative(),
    ts: z.number().int(),
  }),
  z.object({
    type: z.literal("status"),
    sessionId: z.string(),
    status: SessionStatusSchema,
    ts: z.number().int(),
  }),
  z.object({
    type: z.literal("error"),
    sessionId: z.string(),
    code: z.string(),
    message: z.string(),
    ts: z.number().int(),
  }),
  z.object({
    type: z.literal("permission_request"),
    sessionId: z.string(),
    requestId: z.string(),
    toolCallId: z.string().optional(),
    reason: z.string(),
    payload: z.unknown(),
    ts: z.number().int(),
  }),
]);
export type AgentEvent = z.infer<typeof AgentEventSchema>;

/**
 * Top-level protocol messages exchanged over the WebSocket.
 * Discriminated on `type`. Server-to-client events are prefixed with `kind: "event"`.
 */
export const ServerEventSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("event"), event: AgentEventSchema }),
  z.object({
    kind: z.literal("project_state"),
    project: ProjectStateSchema,
  }),
  z.object({
    kind: z.literal("workspace_state"),
    workspace: WorkspaceStateSchema,
  }),
  z.object({
    kind: z.literal("session_state"),
    session: SessionStateSchema,
  }),
  z.object({
    kind: z.literal("worker_report"),
    report: WorkerReportSchema,
  }),
  ContextChangedEventSchema,
  z.object({ kind: z.literal("ping"), ts: z.number().int() }),
  z.object({ kind: z.literal("pong"), ts: z.number().int() }),
]);
export type ServerEvent = z.infer<typeof ServerEventSchema>;

/**
 * Server event kinds added after protocol v1 shipped. A v1 client whose
 * `ServerEventSchema` predates them fails to parse the whole envelope, so the
 * daemon only sends them to clients that advertise `coordinationEvents`.
 */
export const COORDINATION_ONLY_EVENT_KINDS = [
  "project_state",
  "worker_report",
  "context_changed",
] as const;
export type CoordinationOnlyEventKind = (typeof COORDINATION_ONLY_EVENT_KINDS)[number];

const COORDINATION_ONLY_EVENT_KIND_SET: ReadonlySet<string> = new Set(
  COORDINATION_ONLY_EVENT_KINDS,
);

/** True when a server event kind is invisible to clients built before it shipped. */
export function isCoordinationOnlyEventKind(kind: ServerEvent["kind"]): boolean {
  return COORDINATION_ONLY_EVENT_KIND_SET.has(kind);
}

/** True when the event must be withheld from clients that do not advertise `coordinationEvents`. */
export function isCoordinationOnlyEvent(event: Pick<ServerEvent, "kind">): boolean {
  return isCoordinationOnlyEventKind(event.kind);
}

export const ClientCommandSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ping"), ts: z.number().int() }),
  z.object({ type: z.literal("pong"), ts: z.number().int() }),
  z.object({
    type: z.literal("workspace.open"),
    cwd: z.string(),
    requestId: z.string().optional(),
  }),
  z.object({
    type: z.literal("workspace.refresh"),
    workspaceId: z.string(),
    requestId: z.string().optional(),
  }),
  z.object({
    type: z.literal("session.start"),
    workspaceId: z.string(),
    providerId: z.string(),
    modelId: z.string().optional(),
    modeId: z.string().optional(),
    initialPrompt: z.string().optional(),
    requestId: z.string().optional(),
  }),
  z.object({
    type: z.literal("session.resume"),
    handle: z.object({
      provider: z.string(),
      sessionId: z.string(),
      metadata: z.record(z.string(), z.unknown()).optional(),
    }),
    overrides: z
      .object({
        modelId: z.string().optional(),
        modeId: z.string().optional(),
      })
      .optional(),
    requestId: z.string().optional(),
  }),
  z.object({
    type: z.literal("session.fork"),
    sessionId: z.string(),
    requestId: z.string().optional(),
  }),
  z.object({
    type: z.literal("session.send"),
    sessionId: z.string(),
    prompt: z.string(),
    attachments: z.array(z.unknown()).default([]),
    requestId: z.string().optional(),
  }),
  z.object({
    type: z.literal("session.abort"),
    sessionId: z.string(),
    requestId: z.string().optional(),
  }),
  z.object({
    type: z.literal("session.steer"),
    sessionId: z.string(),
    prompt: z.string().trim().min(1),
    requestId: z.string().optional(),
  }),
  z.object({
    type: z.literal("diff.open"),
    sessionId: z.string().optional(),
    path: z.string().optional(),
    requestId: z.string().optional(),
  }),
  z.object({
    type: z.literal("file.open"),
    path: z.string(),
    requestId: z.string().optional(),
  }),
  z.object({
    type: z.literal("git.checkout"),
    workspaceId: z.string(),
    target: z.union([
      z.object({ kind: z.literal("branch"), name: z.string() }),
      z.object({ kind: z.literal("worktree"), name: z.string() }),
      z.object({ kind: z.literal("pr"), number: z.number().int() }),
    ]),
    requestId: z.string().optional(),
  }),
  z.object({
    type: z.literal("subscribe"),
    topics: z.array(z.string()),
  }),
  z.object({
    type: z.literal("unsubscribe"),
    topics: z.array(z.string()),
  }),
  z.object({
    type: z.literal("permission.resolve"),
    requestId: z.string(),
    decision: z.enum(["allow", "deny", "always_allow"]),
  }),
]);
export type ClientCommand = z.infer<typeof ClientCommandSchema>;

/**
 * Generic request/response envelope. Used for one-shot RPCs initiated by the client.
 *
 * Strict on purpose. This is the only frame in the protocol without a
 * discriminator, so an unknown top-level key is how a mistyped or spoofed
 * `kind` would otherwise slip through the union in `EnvelopeSchema` and be
 * silently dropped. `args` is the extension point for call-specific payload.
 */
export const RpcRequestSchema = z
  .object({
    rpc: z.string().min(1),
    requestId: z.string().min(1),
    args: z.unknown().optional(),
  })
  .strict();
export type RpcRequest = z.infer<typeof RpcRequestSchema>;

export const RpcResponseSchema = z.object({
  kind: z.literal("rpc_response"),
  rpc: z.string(),
  requestId: z.string(),
  ok: z.boolean(),
  result: z.unknown().optional(),
  error: z
    .object({
      code: z.string(),
      message: z.string(),
      details: z.unknown().optional(),
    })
    .optional(),
});
export type RpcResponse = z.infer<typeof RpcResponseSchema>;

/** Only the envelope variants sent by the daemon to clients. */
export const ServerEnvelopeSchema = z.union([
  HelloAckMessageSchema,
  RpcResponseSchema,
  z.object({ type: z.literal("error"), code: ErrorCodeSchema, message: z.string() }),
  z.object({ event: ServerEventSchema }),
]);
export type ServerEnvelope = z.infer<typeof ServerEnvelopeSchema>;

/**
 * Wire envelope that wraps either an RPC or a one-way command.
 *
 * The discriminated variants come first because a Zod union returns the first
 * member that parses. `RpcRequestSchema` carries no discriminator and matches
 * on `rpc` plus `requestId` alone, so it has to come last or it swallows every
 * other frame that carries those two fields, including the daemon's own
 * `rpc_response`.
 */
export const EnvelopeSchema = z.union([
  HelloMessageSchema,
  HelloAckMessageSchema,
  RpcResponseSchema,
  z.object({ cmd: ClientCommandSchema }),
  z.object({ event: ServerEventSchema }),
  RpcRequestSchema,
]);
export type Envelope = z.infer<typeof EnvelopeSchema>;
