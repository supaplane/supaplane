import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  link,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
  type FileHandle,
} from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";

import type { Logger } from "pino";
import { z } from "zod";
import {
  CONTEXT_ENTRY_ID_PATTERN,
  CONTEXT_LIMITS,
  ContextCreateArgsSchema,
  ContextDeleteArgsSchema,
  ContextEntrySchema,
  ContextEntryMetaSchema,
  ContextListArgsSchema,
  ContextProjectIdSchema,
  ContextReadArgsSchema,
  ContextSearchArgsSchema,
  ContextTombstoneSchema,
  ContextUpdateArgsSchema,
  DaemonError,
  contextByteLength,
  type ContextBootPreamble,
  type ContextChange,
  type ContextEntry,
  type ContextEntryMeta,
  type ContextListResult,
  type ContextMutationResult,
  type ContextReadResult,
  type ContextRpcName,
  type ContextRpcResult,
  type ContextRpcResultMap,
  type ContextSearchResult,
  type ContextSecretWarning,
  type ContextTombstone,
} from "@echohello/protocol";

import { buildContextBootPreamble, compareContextEntries } from "./project-context-boot.js";
import { applySecretGuard } from "./project-context-secret-guard.js";

/** Advisory cross-process lock settings. In-process ordering is the mutex. */
const LOCK_RETRY_MS = 10;
const LOCK_ACQUIRE_TIMEOUT_MS = 10_000;
const LOCK_STALE_MS = 5_000;
const LOCK_HEARTBEAT_MS = 250;

const PersistedEntryEnvelopeSchema = z.object({
  version: z.literal(1),
  projectId: ContextProjectIdSchema,
  entry: ContextEntrySchema,
});

const PersistedIndexSchema = z.object({
  version: z.literal(1),
  projectId: ContextProjectIdSchema,
  projectRevision: z.number().int().nonnegative(),
  totalBytes: z.number().int().nonnegative(),
  entries: z.array(ContextEntryMetaSchema).max(CONTEXT_LIMITS.maxEntries),
  recentDeletes: z.array(ContextTombstoneSchema).max(CONTEXT_LIMITS.recentDeletesMax),
  droppedDeletesThrough: z.number().int().nonnegative().default(0),
});
type PersistedIndex = z.infer<typeof PersistedIndexSchema>;

const PersistedStateSchema = z.object({
  version: z.literal(1),
  projectId: ContextProjectIdSchema,
  revisionFloor: z.number().int().nonnegative(),
  recentDeletes: z.array(ContextTombstoneSchema).max(CONTEXT_LIMITS.recentDeletesMax),
  droppedDeletesThrough: z.number().int().nonnegative(),
});
type PersistedState = z.infer<typeof PersistedStateSchema>;

const LockOwnerSchema = z.object({
  token: z.string().uuid(),
  pid: z.number().int().positive(),
  acquiredAt: z.number().int().nonnegative(),
});

export interface ProjectContextStoreOptions {
  /** Supaplane home (`~/.supaplane`); context lives outside every Git worktree. */
  readonly supaplaneHome: string;
  readonly logger?: Logger;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolveDelay) => {
    setTimeout(resolveDelay, ms);
  });
}

function assertWithin(root: string, target: string): void {
  if (target !== root && !target.startsWith(root + sep)) {
    throw new DaemonError({
      code: "bad_request",
      message: "Context path escapes its project directory",
    });
  }
}

/** Parse wire args without ever echoing caller-supplied values back. */
function parseArgs<T extends z.ZodTypeAny>(schema: T, args: unknown, rpc: string): z.infer<T> {
  const parsed = schema.safeParse(args);
  if (!parsed.success) {
    throw new DaemonError({
      code: "bad_request",
      message: `Invalid ${rpc} arguments`,
      details: {
        reason: "invalid_args",
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join("."),
          code: issue.code,
        })),
      },
    });
  }
  return parsed.data;
}

function toMeta(entry: ContextEntry): ContextEntryMeta {
  return {
    entryId: entry.entryId,
    projectId: entry.projectId,
    kind: entry.kind,
    title: entry.title,
    summary: entry.summary,
    tags: entry.tags,
    pinned: entry.pinned,
    version: entry.version,
    etag: entry.etag,
    revision: entry.revision,
    bytes: entry.bytes,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
    ...(entry.createdBySessionId !== undefined
      ? { createdBySessionId: entry.createdBySessionId }
      : {}),
    ...(entry.updatedBySessionId !== undefined
      ? { updatedBySessionId: entry.updatedBySessionId }
      : {}),
  };
}

/** Deterministic content hash: same content always yields the same etag. */
function computeEtag(input: {
  kind: string;
  title: string;
  summary: string;
  tags: readonly string[];
  pinned: boolean;
  body: string;
}): string {
  const canonical = JSON.stringify([
    input.kind,
    input.title,
    input.summary,
    [...input.tags],
    input.pinned,
    input.body,
  ]);
  return `sha256:${createHash("sha256").update(canonical).digest("hex")}`;
}

function newEntryId(): string {
  return `ctx_${randomBytes(16).toString("base64url")}`;
}

/**
 * Daemon-owned, file-backed shared context per project.
 *
 * Layout (outside every Git checkout and worktree):
 *
 * ```
 * <supaplaneHome>/projects/<projectId>/context/
 *   .lock
 *   state.json (revision floor + durable tombstones)
 *   index.json (rebuildable cache)
 *   entries/ctx_<base64url>.json
 * ```
 *
 * Every operation — reads included — runs inside a per-project in-process
 * mutex plus an advisory disk lock, so a read never observes a half-applied
 * write and two daemons cannot interleave. Writes are atomic (`0o600` temp file
 * with `flag: "wx"`, then rename) and `index.json` is rebuilt deterministically
 * from `entries/*.json` whenever it is missing, corrupt or out of sync.
 */
export class ProjectContextStore {
  readonly #home: string;
  readonly #logger: Logger | undefined;
  readonly #tails = new Map<string, Promise<void>>();
  readonly #revisionFloor = new Map<string, number>();

  constructor(options: ProjectContextStoreOptions) {
    this.#home = resolve(options.supaplaneHome);
    this.#logger = options.logger?.child({ module: "project-context-store" });
  }

  /** Directory holding one project's context, confined under `<home>/projects`. */
  contextDir(projectId: string): string {
    const parsed = ContextProjectIdSchema.safeParse(projectId);
    if (!parsed.success) {
      throw new DaemonError({ code: "bad_request", message: "Invalid project id" });
    }
    const root = resolve(this.#home, "projects");
    const dir = resolve(root, parsed.data, "context");
    assertWithin(root, dir);
    return dir;
  }

  indexPath(projectId: string): string {
    return join(this.contextDir(projectId), "index.json");
  }

  lockPath(projectId: string): string {
    return join(this.contextDir(projectId), ".lock");
  }

  statePath(projectId: string): string {
    return join(this.contextDir(projectId), "state.json");
  }

  entriesDir(projectId: string): string {
    return join(this.contextDir(projectId), "entries");
  }

  entryPath(projectId: string, entryId: string): string {
    if (!CONTEXT_ENTRY_ID_PATTERN.test(entryId)) {
      throw new DaemonError({ code: "bad_request", message: "Invalid context entry id" });
    }
    const dir = resolve(this.entriesDir(projectId));
    const path = resolve(dir, `${entryId}.json`);
    assertWithin(dir, path);
    return path;
  }

  /** Single typed entry point for every context RPC. */
  async request<K extends ContextRpcName>(rpc: K, args: unknown): Promise<ContextRpcResultMap[K]> {
    const result = await this.#dispatch(rpc, args);
    return result as ContextRpcResultMap[K];
  }

  /** Bounded catalog + pinned bodies for worker and reviewer boot. */
  async boot(projectId: string): Promise<ContextBootPreamble> {
    return this.#withLock(projectId, async () => {
      const index = await this.#loadIndex(projectId);
      return buildContextBootPreamble({
        projectId,
        projectRevision: index.projectRevision,
        entries: index.entries,
        loadBody: async (entryId) => (await this.#readEntryFile(projectId, entryId))?.body ?? null,
      });
    });
  }

  async #dispatch(rpc: ContextRpcName, args: unknown): Promise<ContextRpcResult> {
    switch (rpc) {
      case "context.list": {
        const parsed = parseArgs(ContextListArgsSchema, args, rpc);
        return this.#withLock(parsed.projectId, () =>
          this.#list(parsed.projectId, parsed.sinceRevision),
        );
      }
      case "context.search": {
        const parsed = parseArgs(ContextSearchArgsSchema, args, rpc);
        return this.#withLock(parsed.projectId, () => this.#search(parsed));
      }
      case "context.read": {
        const parsed = parseArgs(ContextReadArgsSchema, args, rpc);
        return this.#withLock(parsed.projectId, () =>
          this.#read(parsed.projectId, parsed.entryId, parsed.ifNoneMatch),
        );
      }
      case "context.create": {
        const parsed = parseArgs(ContextCreateArgsSchema, args, rpc);
        return this.#withLock(parsed.projectId, () => this.#create(parsed), true);
      }
      case "context.update": {
        const parsed = parseArgs(ContextUpdateArgsSchema, args, rpc);
        return this.#withLock(parsed.projectId, () => this.#update(parsed), true);
      }
      case "context.delete": {
        const parsed = parseArgs(ContextDeleteArgsSchema, args, rpc);
        return this.#withLock(
          parsed.projectId,
          () =>
            this.#delete(
              parsed.projectId,
              parsed.entryId,
              parsed.expectedVersion,
              parsed.expectedEtag,
            ),
          true,
        );
      }
      default:
        throw new DaemonError({ code: "not_found", message: `Unknown rpc: ${String(rpc)}` });
    }
  }

  async #list(projectId: string, sinceRevision?: number): Promise<ContextListResult> {
    const index = await this.#loadIndex(projectId);
    const entries = [...index.entries].sort(compareContextEntries);
    const filtered =
      sinceRevision === undefined
        ? entries
        : entries.filter((meta) => meta.revision > sinceRevision);
    const tombstones =
      sinceRevision === undefined
        ? index.recentDeletes
        : index.recentDeletes.filter((tombstone) => tombstone.revision > sinceRevision);
    return {
      projectId,
      projectRevision: index.projectRevision,
      totalBytes: index.totalBytes,
      entries: filtered,
      deletedIds: tombstones.map((tombstone) => tombstone.entryId),
      truncated: sinceRevision !== undefined && sinceRevision < index.droppedDeletesThrough,
    };
  }

  async #search(args: z.infer<typeof ContextSearchArgsSchema>): Promise<ContextSearchResult> {
    const index = await this.#loadIndex(args.projectId);
    const needle = args.query.toLowerCase();
    const kinds = args.kinds === undefined ? null : new Set(args.kinds);
    const tags =
      args.tags === undefined ? null : new Set(args.tags.map((tag) => tag.toLowerCase()));
    const hits: ContextEntryMeta[] = [];

    for (const meta of [...index.entries].sort(compareContextEntries)) {
      if (kinds !== null && !kinds.has(meta.kind)) continue;
      if (tags !== null && !meta.tags.some((tag) => tags.has(tag.toLowerCase()))) continue;
      if (matchesMeta(meta, needle)) {
        hits.push(meta);
        if (hits.length > args.limit) break;
        continue;
      }
      const entry = await this.#readEntryFile(args.projectId, meta.entryId);
      if (entry !== null && entry.body.toLowerCase().includes(needle)) {
        hits.push(meta);
        if (hits.length > args.limit) break;
      }
    }

    return {
      projectId: args.projectId,
      projectRevision: index.projectRevision,
      entries: hits.slice(0, args.limit),
      truncated: hits.length > args.limit,
    };
  }

  async #read(
    projectId: string,
    entryId: string,
    ifNoneMatch?: string,
  ): Promise<ContextReadResult> {
    const index = await this.#loadIndex(projectId);
    const meta = index.entries.find((candidate) => candidate.entryId === entryId);
    if (meta === undefined) {
      throw new DaemonError({ code: "not_found", message: `Context entry not found: ${entryId}` });
    }
    if (ifNoneMatch !== undefined && ifNoneMatch === meta.etag) {
      return { projectId, projectRevision: index.projectRevision, notModified: true, entry: null };
    }
    const entry = await this.#readEntryFile(projectId, entryId);
    if (entry === null) {
      throw new DaemonError({ code: "not_found", message: `Context entry not found: ${entryId}` });
    }
    return { projectId, projectRevision: index.projectRevision, notModified: false, entry };
  }

  async #create(args: z.infer<typeof ContextCreateArgsSchema>): Promise<ContextMutationResult> {
    const guarded = applySecretGuard(
      { title: args.title, summary: args.summary, body: args.body, tags: args.tags },
      { redactSecrets: args.redactSecrets },
    );
    const guardedTags = [...(guarded.value.tags ?? args.tags)];
    const index = await this.#loadIndex(args.projectId);

    if (index.entries.length >= CONTEXT_LIMITS.maxEntries) {
      throw new DaemonError({
        code: "bad_request",
        message: `Project context is limited to ${CONTEXT_LIMITS.maxEntries} entries`,
        details: {
          reason: "limit_exceeded",
          limit: "maxEntries",
          max: CONTEXT_LIMITS.maxEntries,
          current: index.entries.length,
        },
      });
    }

    const bytes = contextByteLength(guarded.value.body);
    if (index.totalBytes + bytes > CONTEXT_LIMITS.maxProjectBytes) {
      throw new DaemonError({
        code: "bad_request",
        message: `Project context is limited to ${CONTEXT_LIMITS.maxProjectBytes} bytes`,
        details: {
          reason: "limit_exceeded",
          limit: "maxProjectBytes",
          max: CONTEXT_LIMITS.maxProjectBytes,
          current: index.totalBytes,
        },
      });
    }

    const now = Date.now();
    const revision = index.projectRevision + 1;
    const entryId = newEntryId();
    const entry = this.#validateEntry({
      entryId,
      projectId: args.projectId,
      kind: args.kind,
      title: guarded.value.title,
      summary: guarded.value.summary,
      tags: guardedTags,
      pinned: args.pinned,
      version: 1,
      etag: computeEtag({
        kind: args.kind,
        title: guarded.value.title,
        summary: guarded.value.summary,
        tags: guardedTags,
        pinned: args.pinned,
        body: guarded.value.body,
      }),
      revision,
      bytes,
      createdAt: now,
      updatedAt: now,
      body: guarded.value.body,
      ...(args.sessionId !== undefined
        ? { createdBySessionId: args.sessionId, updatedBySessionId: args.sessionId }
        : {}),
    });

    await this.#persistState(args.projectId, this.#stateForRevision(index, revision));
    await this.#writeEntryFile(args.projectId, entry, false);
    await this.#persistIndex(args.projectId, {
      ...index,
      projectRevision: revision,
      totalBytes: index.totalBytes + bytes,
      entries: [...index.entries, toMeta(entry)],
    });

    return this.#mutationResult(args.projectId, revision, entry, "create", guarded.warnings);
  }

  async #update(args: z.infer<typeof ContextUpdateArgsSchema>): Promise<ContextMutationResult> {
    const index = await this.#loadIndex(args.projectId);
    const current = await this.#requireEntry(args.projectId, args.entryId, index);
    this.#assertFresh(args.entryId, current, args.expectedVersion, args.expectedEtag);

    const merged = {
      kind: args.patch.kind ?? current.kind,
      title: args.patch.title ?? current.title,
      summary: args.patch.summary ?? current.summary,
      tags: args.patch.tags ?? current.tags,
      pinned: args.patch.pinned ?? current.pinned,
      body: args.patch.body ?? current.body,
    };
    const guarded = applySecretGuard(
      { title: merged.title, summary: merged.summary, body: merged.body, tags: merged.tags },
      { redactSecrets: args.redactSecrets },
    );
    const guardedTags = [...(guarded.value.tags ?? merged.tags)];

    const bytes = contextByteLength(guarded.value.body);
    const projected = index.totalBytes - current.bytes + bytes;
    if (projected > CONTEXT_LIMITS.maxProjectBytes) {
      throw new DaemonError({
        code: "bad_request",
        message: `Project context is limited to ${CONTEXT_LIMITS.maxProjectBytes} bytes`,
        details: {
          reason: "limit_exceeded",
          limit: "maxProjectBytes",
          max: CONTEXT_LIMITS.maxProjectBytes,
          current: index.totalBytes,
        },
      });
    }

    const now = Date.now();
    const revision = index.projectRevision + 1;
    const entry = this.#validateEntry({
      entryId: current.entryId,
      projectId: args.projectId,
      kind: merged.kind,
      title: guarded.value.title,
      summary: guarded.value.summary,
      tags: guardedTags,
      pinned: merged.pinned,
      version: current.version + 1,
      etag: computeEtag({
        kind: merged.kind,
        title: guarded.value.title,
        summary: guarded.value.summary,
        tags: guardedTags,
        pinned: merged.pinned,
        body: guarded.value.body,
      }),
      revision,
      bytes,
      createdAt: current.createdAt,
      updatedAt: now,
      body: guarded.value.body,
      ...(current.createdBySessionId !== undefined
        ? { createdBySessionId: current.createdBySessionId }
        : {}),
      ...(args.sessionId !== undefined ? { updatedBySessionId: args.sessionId } : {}),
    });

    await this.#persistState(args.projectId, this.#stateForRevision(index, revision));
    await this.#writeEntryFile(args.projectId, entry, true);
    await this.#persistIndex(args.projectId, {
      ...index,
      projectRevision: revision,
      totalBytes: projected,
      entries: index.entries.map((meta) => (meta.entryId === entry.entryId ? toMeta(entry) : meta)),
    });

    return this.#mutationResult(args.projectId, revision, entry, "update", guarded.warnings);
  }

  async #delete(
    projectId: string,
    entryId: string,
    expectedVersion: number,
    expectedEtag?: string,
  ): Promise<ContextMutationResult> {
    const index = await this.#loadIndex(projectId);
    const current = await this.#requireEntry(projectId, entryId, index);
    this.#assertFresh(entryId, current, expectedVersion, expectedEtag);

    const now = Date.now();
    const revision = index.projectRevision + 1;
    const tombstone: ContextTombstone = {
      entryId,
      revision,
      version: current.version,
      deletedAt: now,
    };
    const state = this.#stateForRevision(index, revision, tombstone);
    // Tombstone and revision become durable before the body can disappear.
    await this.#persistState(projectId, state);
    await rm(this.entryPath(projectId, entryId), { force: true });

    await this.#persistIndex(projectId, {
      ...index,
      projectRevision: revision,
      totalBytes: Math.max(0, index.totalBytes - current.bytes),
      entries: index.entries.filter((meta) => meta.entryId !== entryId),
      recentDeletes: state.recentDeletes,
      droppedDeletesThrough: state.droppedDeletesThrough,
    });

    const change: ContextChange = {
      projectId,
      entryId,
      op: "delete",
      projectRevision: revision,
      version: current.version,
      etag: current.etag,
      meta: null,
      ts: now,
    };
    return { projectId, projectRevision: revision, entry: null, change, warnings: [] };
  }

  #mutationResult(
    projectId: string,
    projectRevision: number,
    entry: ContextEntry,
    op: "create" | "update",
    warnings: readonly ContextSecretWarning[],
  ): ContextMutationResult {
    const meta = toMeta(entry);
    return {
      projectId,
      projectRevision,
      entry: meta,
      change: {
        projectId,
        entryId: entry.entryId,
        op,
        projectRevision,
        version: entry.version,
        etag: entry.etag,
        meta,
        ts: entry.updatedAt,
      },
      warnings: [...warnings],
    };
  }

  #validateEntry(candidate: ContextEntry): ContextEntry {
    const parsed = ContextEntrySchema.safeParse(candidate);
    if (!parsed.success) {
      throw new DaemonError({
        code: "bad_request",
        message: "Context entry is invalid after validation",
        details: {
          reason: "invalid_entry",
          issues: parsed.error.issues.map((issue) => ({
            path: issue.path.join("."),
            code: issue.code,
          })),
        },
      });
    }
    return parsed.data;
  }

  #assertFresh(
    entryId: string,
    current: ContextEntry,
    expectedVersion: number,
    expectedEtag: string | undefined,
  ): void {
    if (
      current.version === expectedVersion &&
      (expectedEtag === undefined || current.etag === expectedEtag)
    ) {
      return;
    }
    throw new DaemonError({
      code: "conflict",
      message: `Context entry ${entryId} changed since v${expectedVersion}`,
      details: {
        currentVersion: current.version,
        currentEtag: current.etag,
        currentMeta: toMeta(current),
      },
    });
  }

  async #requireEntry(
    projectId: string,
    entryId: string,
    index: PersistedIndex,
  ): Promise<ContextEntry> {
    const meta = index.entries.find((candidate) => candidate.entryId === entryId);
    const entry = meta === undefined ? null : await this.#readEntryFile(projectId, entryId);
    if (entry === null) {
      throw new DaemonError({ code: "not_found", message: `Context entry not found: ${entryId}` });
    }
    return entry;
  }

  async #readEntryFile(projectId: string, entryId: string): Promise<ContextEntry | null> {
    const path = this.entryPath(projectId, entryId);
    let raw: string;
    try {
      const info = await lstat(path);
      if (!info.isFile() || info.isSymbolicLink()) {
        throw new DaemonError({
          code: "bad_request",
          message: "Context entry is not a regular file",
        });
      }
      const realEntries = await realpath(this.entriesDir(projectId));
      const realEntry = await realpath(path);
      assertWithin(realEntries, realEntry);
      raw = await readFile(path, "utf8");
    } catch (err) {
      if (isMissingFileError(err)) return null;
      if (err instanceof DaemonError) throw err;
      throw err;
    }

    try {
      const envelope = PersistedEntryEnvelopeSchema.parse(JSON.parse(raw));
      const entry = envelope.entry;
      if (
        envelope.projectId !== projectId ||
        entry.projectId !== projectId ||
        entry.entryId !== entryId ||
        entry.bytes !== contextByteLength(entry.body) ||
        entry.etag !== computeEtag(entry)
      ) {
        this.#logger?.warn({ projectId, entryId }, "ignoring inconsistent context entry file");
        return null;
      }
      return entry;
    } catch {
      this.#logger?.warn({ projectId, entryId }, "ignoring unreadable context entry file");
      return null;
    }
  }

  async #writeEntryFile(projectId: string, entry: ContextEntry, overwrite: boolean): Promise<void> {
    if (entry.projectId !== projectId) {
      throw new DaemonError({ code: "bad_request", message: "Context entry project mismatch" });
    }
    await this.#writeJsonAtomic(
      this.entryPath(projectId, entry.entryId),
      { version: 1, projectId, entry },
      overwrite,
    );
  }

  #stateForRevision(
    index: PersistedIndex,
    revision: number,
    tombstone?: ContextTombstone,
  ): PersistedState {
    const allDeletes =
      tombstone === undefined ? index.recentDeletes : [...index.recentDeletes, tombstone];
    const recentDeletes = allDeletes.slice(-CONTEXT_LIMITS.recentDeletesMax);
    const dropped = allDeletes.slice(0, Math.max(0, allDeletes.length - recentDeletes.length));
    const droppedDeletesThrough = dropped.reduce(
      (max, item) => Math.max(max, item.revision),
      index.droppedDeletesThrough,
    );
    return {
      version: 1,
      projectId: index.projectId,
      revisionFloor: revision,
      recentDeletes,
      droppedDeletesThrough,
    };
  }

  async #persistState(projectId: string, state: PersistedState): Promise<void> {
    const floor = this.#revisionFloor.get(projectId) ?? 0;
    this.#revisionFloor.set(projectId, Math.max(floor, state.revisionFloor));
    await this.#writeJsonAtomic(this.statePath(projectId), state);
  }

  async #persistIndex(projectId: string, index: PersistedIndex): Promise<void> {
    await this.#writeJsonAtomic(this.indexPath(projectId), index);
  }

  async #contextExists(projectId: string): Promise<boolean> {
    try {
      const info = await lstat(this.contextDir(projectId));
      if (!info.isDirectory() || info.isSymbolicLink()) {
        throw new DaemonError({
          code: "bad_request",
          message: "Context directory is not confined",
        });
      }
      const realHome = await realpath(this.#home);
      const realContext = await realpath(this.contextDir(projectId));
      assertWithin(realHome, realContext);
      return true;
    } catch (err) {
      if (isMissingFileError(err)) return false;
      throw err;
    }
  }

  async #listEntryIds(projectId: string): Promise<string[]> {
    let names: string[];
    try {
      const dir = this.entriesDir(projectId);
      const info = await lstat(dir);
      if (!info.isDirectory() || info.isSymbolicLink()) {
        throw new DaemonError({
          code: "bad_request",
          message: "Entries directory is not confined",
        });
      }
      const realContext = await realpath(this.contextDir(projectId));
      const realEntries = await realpath(dir);
      assertWithin(realContext, realEntries);
      names = await readdir(dir);
    } catch (err) {
      if (isMissingFileError(err)) return [];
      throw err;
    }
    const ids: string[] = [];
    for (const name of names) {
      if (!name.endsWith(".json")) continue;
      const id = name.slice(0, -".json".length);
      if (CONTEXT_ENTRY_ID_PATTERN.test(id)) ids.push(id);
    }
    return ids.sort();
  }

  async #loadState(
    projectId: string,
    indexHint: PersistedIndex | null = null,
  ): Promise<PersistedState> {
    const localFloor = this.#revisionFloor.get(projectId) ?? 0;
    try {
      const raw = await readFile(this.statePath(projectId), "utf8");
      const result = PersistedStateSchema.safeParse(JSON.parse(raw));
      if (result.success && result.data.projectId === projectId) {
        const floor = Math.max(localFloor, result.data.revisionFloor);
        this.#revisionFloor.set(projectId, floor);
        return { ...result.data, revisionFloor: floor };
      }
    } catch {
      // Missing or corrupt state falls back to the validated index hint below.
    }
    const floor = Math.max(localFloor, indexHint?.projectRevision ?? 0);
    if (floor > 0) this.#revisionFloor.set(projectId, floor);
    return {
      version: 1,
      projectId,
      revisionFloor: floor,
      recentDeletes: indexHint?.recentDeletes ?? [],
      droppedDeletesThrough: indexHint?.droppedDeletesThrough ?? 0,
    };
  }

  /** Recompute all authoritative metadata; `index.json` is only a checked cache. */
  async #loadIndex(projectId: string): Promise<PersistedIndex> {
    if (!(await this.#contextExists(projectId))) {
      return {
        version: 1,
        projectId,
        projectRevision: this.#revisionFloor.get(projectId) ?? 0,
        totalBytes: 0,
        entries: [],
        recentDeletes: [],
        droppedDeletesThrough: 0,
      };
    }

    let parsed: PersistedIndex | null = null;
    try {
      const raw = await readFile(this.indexPath(projectId), "utf8");
      const result = PersistedIndexSchema.safeParse(JSON.parse(raw));
      if (result.success && result.data.projectId === projectId) parsed = result.data;
    } catch {
      parsed = null;
    }

    const state = await this.#loadState(projectId, parsed);
    const tombstones = new Map(state.recentDeletes.map((item) => [item.entryId, item]));
    const onDisk = await this.#listEntryIds(projectId);
    const allEntries: ContextEntryMeta[] = [];
    for (const entryId of onDisk) {
      const entry = await this.#readEntryFile(projectId, entryId);
      if (entry === null) continue;
      const tombstone = tombstones.get(entryId);
      if (tombstone !== undefined && tombstone.revision >= entry.revision) continue;
      allEntries.push(toMeta(entry));
    }

    const entries: ContextEntryMeta[] = [];
    let totalBytes = 0;
    for (const meta of [...allEntries].sort(compareContextEntries)) {
      if (entries.length >= CONTEXT_LIMITS.maxEntries) break;
      if (totalBytes + meta.bytes > CONTEXT_LIMITS.maxProjectBytes) continue;
      entries.push(meta);
      totalBytes += meta.bytes;
    }
    entries.sort(compareEntryIds);
    const maxEntryRevision = allEntries.reduce((max, meta) => Math.max(max, meta.revision), 0);
    const index: PersistedIndex = {
      version: 1,
      projectId,
      projectRevision: Math.max(state.revisionFloor, maxEntryRevision),
      totalBytes,
      entries,
      recentDeletes: state.recentDeletes,
      droppedDeletesThrough: state.droppedDeletesThrough,
    };

    if (parsed === null || !indexMatches(parsed, index)) {
      this.#logger?.warn(
        { projectId, indexed: parsed?.entries.length ?? 0, onDisk: onDisk.length },
        "project context index is stale; rebuilding from authoritative files",
      );
      await this.#persistIndex(projectId, index);
    }
    return index;
  }

  async #writeJsonAtomic(path: string, value: unknown, overwrite = true): Promise<void> {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const realHome = await realpath(this.#home);
    const realParent = await realpath(dirname(path));
    assertWithin(realHome, realParent);
    const temp = `${path}.${randomUUID()}.tmp`;
    try {
      await writeFile(temp, JSON.stringify(value, null, 2), { mode: 0o600, flag: "wx" });
      if (overwrite) {
        await rename(temp, path);
      } else {
        await link(temp, path);
        await rm(temp, { force: true });
      }
    } catch (err) {
      await rm(temp, { force: true });
      if (!overwrite && (err as NodeJS.ErrnoException).code === "EEXIST") {
        throw new DaemonError({ code: "conflict", message: "Context entry already exists" });
      }
      throw err;
    }
  }

  /** Serialize in-process, then hold an owned, heartbeating advisory disk lock. */
  #withLock<T>(projectId: string, task: () => Promise<T>, create = false): Promise<T> {
    const previous = this.#tails.get(projectId) ?? Promise.resolve();
    const result = previous.then(async () => {
      const release = await this.#acquireDiskLock(projectId, create);
      try {
        return await task();
      } finally {
        await release();
      }
    });
    this.#tails.set(
      projectId,
      result.then(
        () => undefined,
        () => undefined,
      ),
    );
    return result;
  }

  async #acquireDiskLock(projectId: string, create: boolean): Promise<() => Promise<void>> {
    const path = this.lockPath(projectId);
    if (create) {
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    } else if (!(await this.#contextExists(projectId))) {
      return async () => undefined;
    }
    const realHome = await realpath(this.#home);
    assertWithin(realHome, await realpath(dirname(path)));
    const deadline = Date.now() + LOCK_ACQUIRE_TIMEOUT_MS;

    for (;;) {
      let handle: FileHandle | undefined;
      const owner = { token: randomUUID(), pid: process.pid, acquiredAt: Date.now() };
      try {
        handle = await open(path, "wx", 0o600);
        await handle.writeFile(JSON.stringify(owner), "utf8");
        await handle.sync();
        const held = handle;
        const heartbeat = setInterval(() => {
          void held.utimes(new Date(), new Date()).catch(() => undefined);
        }, LOCK_HEARTBEAT_MS);
        heartbeat.unref();
        return async () => {
          clearInterval(heartbeat);
          try {
            const heldInfo = await held.stat();
            const pathInfo = await lstat(path);
            let currentToken: string | null = null;
            try {
              currentToken = LockOwnerSchema.parse(JSON.parse(await readFile(path, "utf8"))).token;
            } catch {
              // A malformed or foreign replacement is never ours to release.
            }
            if (
              currentToken === owner.token &&
              pathInfo.dev === heldInfo.dev &&
              pathInfo.ino === heldInfo.ino
            ) {
              const released = `${path}.${owner.token}.released`;
              await rename(path, released);
              await rm(released, { force: true });
            }
          } catch (err) {
            if (!isMissingFileError(err)) throw err;
          } finally {
            await held.close();
          }
        };
      } catch (err) {
        await handle?.close().catch(() => undefined);
        if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
        try {
          const info = await stat(path);
          const raw = await readFile(path, "utf8");
          if (Date.now() - info.mtimeMs > LOCK_STALE_MS) {
            const quarantine = `${path}.stale.${randomUUID()}`;
            await rename(path, quarantine);
            const movedInfo = await stat(quarantine);
            const movedRaw = await readFile(quarantine, "utf8");
            if (
              movedInfo.ino === info.ino &&
              movedInfo.mtimeMs === info.mtimeMs &&
              movedRaw === raw
            ) {
              await rm(quarantine, { force: true });
            } else {
              // A heartbeat won the race; restore without replacing any fresh lock.
              await link(quarantine, path)
                .catch(() => undefined)
                .finally(() => rm(quarantine, { force: true }).catch(() => undefined));
            }
            continue;
          }
        } catch (staleErr) {
          if (!isMissingFileError(staleErr)) {
            // Races with another lock acquirer are retried until the deadline.
          }
        }
        if (Date.now() > deadline) {
          throw new DaemonError({
            code: "timeout",
            message: "Timed out acquiring the project context lock",
          });
        }
        await delay(LOCK_RETRY_MS);
      }
    }
  }
}

function isMissingFileError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === "ENOENT" || code === "ENOTDIR";
}

function compareEntryIds(a: ContextEntryMeta, b: ContextEntryMeta): number {
  return a.entryId < b.entryId ? -1 : a.entryId > b.entryId ? 1 : 0;
}

function indexMatches(cached: PersistedIndex, rebuilt: PersistedIndex): boolean {
  if (
    cached.projectRevision !== rebuilt.projectRevision ||
    cached.totalBytes !== rebuilt.totalBytes ||
    cached.droppedDeletesThrough !== rebuilt.droppedDeletesThrough ||
    JSON.stringify(cached.recentDeletes) !== JSON.stringify(rebuilt.recentDeletes) ||
    cached.entries.length !== rebuilt.entries.length
  ) {
    return false;
  }
  const expected = new Map(rebuilt.entries.map((meta) => [meta.entryId, meta]));
  if (expected.size !== rebuilt.entries.length) return false;
  return cached.entries.every((meta) => {
    const actual = expected.get(meta.entryId);
    return actual !== undefined && JSON.stringify(meta) === JSON.stringify(actual);
  });
}

function matchesMeta(meta: ContextEntryMeta, needle: string): boolean {
  return (
    meta.title.toLowerCase().includes(needle) ||
    meta.summary.toLowerCase().includes(needle) ||
    meta.tags.some((tag) => tag.toLowerCase().includes(needle)) ||
    meta.entryId.toLowerCase().includes(needle)
  );
}
