import { z } from "zod";

/**
 * Hard limits enforced before any shared context entry is persisted.
 *
 * Bytes are always UTF-8 bytes, never code units, so multi-byte Markdown
 * cannot slip past a limit by counting characters.
 */
export const CONTEXT_LIMITS = {
  /** Maximum character length of an entry title. */
  titleMaxChars: 200,
  /** Maximum character length of an entry summary. */
  summaryMaxChars: 400,
  /** Maximum character length of a single tag. */
  tagMaxChars: 64,
  /** Maximum UTF-8 byte length of an entry Markdown body. */
  bodyMaxBytes: 64 * 1024,
  /** Maximum number of tags on one entry. */
  maxTags: 16,
  /** Maximum number of live entries per project. */
  maxEntries: 256,
  /** Maximum summed body bytes per project. */
  maxProjectBytes: 8 * 1024 * 1024,
  /** Maximum character length of a `context.search` query. */
  searchQueryMaxChars: 256,
  /** Maximum number of `context.search` hits returned in one call. */
  searchMaxResults: 64,
  /** Maximum number of entries listed in a boot catalog. */
  bootCatalogMaxEntries: 32,
  /** Maximum UTF-8 byte length of the rendered boot catalog. */
  bootCatalogMaxBytes: 4 * 1024,
  /** Maximum UTF-8 byte length of pinned bodies injected on boot. */
  bootPinnedBodyMaxBytes: 12 * 1024,
  /** Hard ceiling for the whole boot preamble (catalog + pinned bodies). */
  bootPreambleMaxBytes: 16 * 1024,
  /** Maximum number of retained delete tombstones per project. */
  recentDeletesMax: 256,
} as const;

/** UTF-8 byte length used by every context limit check. */
export function contextByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

/** Daemon-generated entry identifier. Confined so it can never escape its directory. */
export const CONTEXT_ENTRY_ID_PATTERN = /^ctx_[A-Za-z0-9_-]{12,32}$/;

/** Daemon-generated project identifier shape used for path confinement. */
export const CONTEXT_PROJECT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export const ContextEntryIdSchema = z
  .string()
  .regex(CONTEXT_ENTRY_ID_PATTERN, "Context entry id must match ctx_[A-Za-z0-9_-]{12,32}");
export type ContextEntryId = z.infer<typeof ContextEntryIdSchema>;

export const ContextProjectIdSchema = z
  .string()
  .regex(CONTEXT_PROJECT_ID_PATTERN, "Project id must be a confined path segment")
  .refine((value) => value !== "." && value !== "..", "Project id must not be a relative segment");
export type ContextProjectId = z.infer<typeof ContextProjectIdSchema>;

/** What kind of durable knowledge an entry holds. */
export const ContextEntryKindSchema = z.enum(["decision", "research", "convention", "artifact"]);
export type ContextEntryKind = z.infer<typeof ContextEntryKindSchema>;

/** Deterministic content hash used for OCC and `ifNoneMatch` short-circuits. */
export const ContextEtagSchema = z
  .string()
  .regex(/^sha256:[0-9a-f]{64}$/, "etag must be sha256 hex");
export type ContextEtag = z.infer<typeof ContextEtagSchema>;

const ContextTitleSchema = z.string().trim().min(1).max(CONTEXT_LIMITS.titleMaxChars);
const ContextSummarySchema = z.string().trim().max(CONTEXT_LIMITS.summaryMaxChars);
const ContextTagSchema = z.string().trim().min(1).max(CONTEXT_LIMITS.tagMaxChars);
const ContextTagsSchema = z.array(ContextTagSchema).max(CONTEXT_LIMITS.maxTags).default([]);
const ContextBodySchema = z
  .string()
  .min(1)
  .max(CONTEXT_LIMITS.bodyMaxBytes)
  .refine(
    (value) => contextByteLength(value) <= CONTEXT_LIMITS.bodyMaxBytes,
    `Body must be at most ${CONTEXT_LIMITS.bodyMaxBytes} bytes`,
  );

/** Metadata-only view of an entry. Never carries the Markdown body. */
export const ContextEntryMetaSchema = z.object({
  entryId: ContextEntryIdSchema,
  projectId: ContextProjectIdSchema,
  kind: ContextEntryKindSchema,
  title: ContextTitleSchema,
  summary: ContextSummarySchema,
  tags: ContextTagsSchema,
  pinned: z.boolean().default(false),
  /** Monotonic per-entry write counter, starting at 1. */
  version: z.number().int().positive(),
  etag: ContextEtagSchema,
  /** Project revision this entry was last written at. */
  revision: z.number().int().nonnegative(),
  /** UTF-8 byte length of the Markdown body. */
  bytes: z.number().int().nonnegative().max(CONTEXT_LIMITS.bodyMaxBytes),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
  createdBySessionId: z.string().min(1).max(256).optional(),
  updatedBySessionId: z.string().min(1).max(256).optional(),
});
export type ContextEntryMeta = z.infer<typeof ContextEntryMetaSchema>;

/** Full entry as persisted: metadata plus the Markdown body. */
export const ContextEntrySchema = ContextEntryMetaSchema.extend({ body: ContextBodySchema });
export type ContextEntry = z.infer<typeof ContextEntrySchema>;

/** Tombstone retained so delta sync can report deletes after the fact. */
export const ContextTombstoneSchema = z.object({
  entryId: ContextEntryIdSchema,
  revision: z.number().int().positive(),
  version: z.number().int().positive(),
  deletedAt: z.number().int(),
});
export type ContextTombstone = z.infer<typeof ContextTombstoneSchema>;

export const ContextChangeOpSchema = z.enum(["create", "update", "delete"]);
export type ContextChangeOp = z.infer<typeof ContextChangeOpSchema>;

/**
 * Metadata-only change record. Deliberately omits `body` so it stays cheap to
 * broadcast, including over the encrypted relay.
 */
export const ContextChangeSchema = z.object({
  projectId: ContextProjectIdSchema,
  entryId: ContextEntryIdSchema,
  op: ContextChangeOpSchema,
  projectRevision: z.number().int().positive(),
  version: z.number().int().positive(),
  etag: ContextEtagSchema,
  /** `null` for `delete`, where only the tombstone metadata survives. */
  meta: ContextEntryMetaSchema.nullable(),
  ts: z.number().int(),
});
export type ContextChange = z.infer<typeof ContextChangeSchema>;

/**
 * Server event variant to append to `ServerEventSchema`. Broadcast only on
 * `context:<projectId>` and `project:<projectId>` topics.
 */
export const ContextChangedEventSchema = z.object({
  kind: z.literal("context_changed"),
  change: ContextChangeSchema,
});
export type ContextChangedEvent = z.infer<typeof ContextChangedEventSchema>;

/** Additive `ServerCapabilitiesSchema` field for project context support. */
export const ProjectContextCapabilitySchema = z.object({
  projectContext: z.boolean().default(false),
});
export type ProjectContextCapability = z.infer<typeof ProjectContextCapabilitySchema>;

/** Field a SecretGuard hit was found in. Values are never reported. */
export const ContextSecretFieldSchema = z.enum(["title", "summary", "body", "tags"]);
export type ContextSecretField = z.infer<typeof ContextSecretFieldSchema>;

/** Redaction warning. Carries the rule id and a count, never the matched value. */
export const ContextSecretWarningSchema = z.object({
  ruleId: z.string().min(1).max(64),
  field: ContextSecretFieldSchema,
  count: z.number().int().positive(),
});
export type ContextSecretWarning = z.infer<typeof ContextSecretWarningSchema>;

/** Supported project-context RPC method names. */
export const CONTEXT_RPCS = [
  "context.list",
  "context.search",
  "context.read",
  "context.create",
  "context.update",
  "context.delete",
] as const;
export type ContextRpcName = (typeof CONTEXT_RPCS)[number];

export const CONTEXT_READ_RPCS = ["context.list", "context.search", "context.read"] as const;
export type ContextReadRpcName = (typeof CONTEXT_READ_RPCS)[number];

export const CONTEXT_WRITE_RPCS = ["context.create", "context.update", "context.delete"] as const;
export type ContextWriteRpcName = (typeof CONTEXT_WRITE_RPCS)[number];

export const ContextListArgsSchema = z
  .object({
    projectId: ContextProjectIdSchema,
    /** When set, only entries and tombstones newer than this revision are returned. */
    sinceRevision: z.number().int().nonnegative().optional(),
  })
  .strict();
export type ContextListArgs = z.infer<typeof ContextListArgsSchema>;

export const ContextSearchArgsSchema = z
  .object({
    projectId: ContextProjectIdSchema,
    query: z.string().trim().min(1).max(CONTEXT_LIMITS.searchQueryMaxChars),
    kinds: z.array(ContextEntryKindSchema).max(4).optional(),
    tags: z.array(ContextTagSchema).max(CONTEXT_LIMITS.maxTags).optional(),
    limit: z.number().int().min(1).max(CONTEXT_LIMITS.searchMaxResults).default(16),
  })
  .strict();
export type ContextSearchArgs = z.infer<typeof ContextSearchArgsSchema>;

export const ContextReadArgsSchema = z
  .object({
    projectId: ContextProjectIdSchema,
    entryId: ContextEntryIdSchema,
    /** Short-circuits to `notModified` when it still matches the stored etag. */
    ifNoneMatch: ContextEtagSchema.optional(),
  })
  .strict();
export type ContextReadArgs = z.infer<typeof ContextReadArgsSchema>;

const ContextSessionIdSchema = z.string().min(1).max(256).optional();

export const ContextCreateArgsSchema = z
  .object({
    projectId: ContextProjectIdSchema,
    kind: ContextEntryKindSchema,
    title: ContextTitleSchema,
    summary: ContextSummarySchema.default(""),
    body: ContextBodySchema,
    tags: ContextTagsSchema,
    pinned: z.boolean().default(false),
    sessionId: ContextSessionIdSchema,
    /** Replace credential-like spans with `[REDACTED:<ruleId>]` instead of rejecting. */
    redactSecrets: z.boolean().default(false),
  })
  .strict();
export type ContextCreateArgs = z.infer<typeof ContextCreateArgsSchema>;

export const ContextUpdatePatchSchema = z
  .object({
    kind: ContextEntryKindSchema.optional(),
    title: ContextTitleSchema.optional(),
    summary: ContextSummarySchema.optional(),
    body: ContextBodySchema.optional(),
    tags: ContextTagsSchema.optional(),
    pinned: z.boolean().optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, "patch requires at least one field");
export type ContextUpdatePatch = z.infer<typeof ContextUpdatePatchSchema>;

export const ContextUpdateArgsSchema = z
  .object({
    projectId: ContextProjectIdSchema,
    entryId: ContextEntryIdSchema,
    /** Required optimistic-concurrency guard. */
    expectedVersion: z.number().int().positive(),
    expectedEtag: ContextEtagSchema.optional(),
    patch: ContextUpdatePatchSchema,
    sessionId: ContextSessionIdSchema,
    redactSecrets: z.boolean().default(false),
  })
  .strict();
export type ContextUpdateArgs = z.infer<typeof ContextUpdateArgsSchema>;

export const ContextDeleteArgsSchema = z
  .object({
    projectId: ContextProjectIdSchema,
    entryId: ContextEntryIdSchema,
    /** Required optimistic-concurrency guard. */
    expectedVersion: z.number().int().positive(),
    expectedEtag: ContextEtagSchema.optional(),
    /** Required by capability-token ACLs; optional for trusted in-process callers. */
    sessionId: ContextSessionIdSchema,
  })
  .strict();
export type ContextDeleteArgs = z.infer<typeof ContextDeleteArgsSchema>;

export const ContextListResultSchema = z.object({
  projectId: ContextProjectIdSchema,
  projectRevision: z.number().int().nonnegative(),
  totalBytes: z.number().int().nonnegative(),
  entries: z.array(ContextEntryMetaSchema).max(CONTEXT_LIMITS.maxEntries),
  /** Ids deleted after `sinceRevision`, oldest first. */
  deletedIds: z.array(ContextEntryIdSchema).max(CONTEXT_LIMITS.recentDeletesMax),
  /**
   * True when tombstones at or below the retained window were dropped, so a
   * `sinceRevision` delta may be incomplete — the client must full-resync.
   * Always false for a full list (no `sinceRevision`).
   */
  truncated: z.boolean().default(false),
});
export type ContextListResult = z.infer<typeof ContextListResultSchema>;

export const ContextSearchResultSchema = z.object({
  projectId: ContextProjectIdSchema,
  projectRevision: z.number().int().nonnegative(),
  entries: z.array(ContextEntryMetaSchema).max(CONTEXT_LIMITS.searchMaxResults),
  truncated: z.boolean(),
});
export type ContextSearchResult = z.infer<typeof ContextSearchResultSchema>;

export const ContextReadResultSchema = z.object({
  projectId: ContextProjectIdSchema,
  projectRevision: z.number().int().nonnegative(),
  /** True when `ifNoneMatch` still matched, so no body was sent. */
  notModified: z.boolean(),
  entry: ContextEntrySchema.nullable(),
});
export type ContextReadResult = z.infer<typeof ContextReadResultSchema>;

/**
 * Result of every mutation. `change` is metadata-only and can be broadcast
 * verbatim as the payload of a `context_changed` event.
 */
export const ContextMutationResultSchema = z.object({
  projectId: ContextProjectIdSchema,
  projectRevision: z.number().int().positive(),
  /** `null` for `delete`. */
  entry: ContextEntryMetaSchema.nullable(),
  change: ContextChangeSchema,
  warnings: z.array(ContextSecretWarningSchema).max(64),
});
export type ContextMutationResult = z.infer<typeof ContextMutationResultSchema>;

/** Result type for each context RPC, keyed by method name. */
export interface ContextRpcResultMap {
  "context.list": ContextListResult;
  "context.search": ContextSearchResult;
  "context.read": ContextReadResult;
  "context.create": ContextMutationResult;
  "context.update": ContextMutationResult;
  "context.delete": ContextMutationResult;
}

export type ContextRpcResult =
  | ContextListResult
  | ContextSearchResult
  | ContextReadResult
  | ContextMutationResult;

export const ContextBootPinnedEntrySchema = z.object({
  entryId: ContextEntryIdSchema,
  title: ContextTitleSchema,
  version: z.number().int().positive(),
  body: z
    .string()
    .refine(
      (value) => contextByteLength(value) <= CONTEXT_LIMITS.bootPinnedBodyMaxBytes,
      `Pinned boot body must be at most ${CONTEXT_LIMITS.bootPinnedBodyMaxBytes} bytes`,
    ),
});
export type ContextBootPinnedEntry = z.infer<typeof ContextBootPinnedEntrySchema>;

/**
 * Bounded boot payload for worker and reviewer sessions: a compact catalog plus
 * pinned bodies and pointers to on-demand tools. Never contains transcripts.
 */
export const ContextBootPreambleSchema = z.object({
  projectId: ContextProjectIdSchema,
  projectRevision: z.number().int().nonnegative(),
  entryCount: z.number().int().nonnegative().max(CONTEXT_LIMITS.maxEntries),
  catalog: z.array(ContextEntryMetaSchema).max(CONTEXT_LIMITS.bootCatalogMaxEntries),
  pinned: z.array(ContextBootPinnedEntrySchema).max(CONTEXT_LIMITS.maxEntries),
  preamble: z
    .string()
    .refine(
      (value) => contextByteLength(value) <= CONTEXT_LIMITS.bootPreambleMaxBytes,
      `Boot preamble must be at most ${CONTEXT_LIMITS.bootPreambleMaxBytes} bytes`,
    ),
  bytes: z.number().int().nonnegative().max(CONTEXT_LIMITS.bootPreambleMaxBytes),
  /** True when catalog entries or pinned bodies were dropped to stay bounded. */
  truncated: z.boolean(),
});
export type ContextBootPreamble = z.infer<typeof ContextBootPreambleSchema>;

export const CONTEXT_TOPIC_PREFIX = "context:";
export const PROJECT_TOPIC_PREFIX = "project:";

/** Topics a `context_changed` event for `projectId` is broadcast on. */
export function contextEventTopics(projectId: string): string[] {
  return [`${CONTEXT_TOPIC_PREFIX}${projectId}`, `${PROJECT_TOPIC_PREFIX}${projectId}`];
}
