import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { z } from "zod";
import {
  DaemonError,
  SessionOwnershipSchema,
  SessionPolicySchema,
  SessionRoleSchema,
  SessionStatusSchema,
  WorkerReportSchema,
  type SessionState,
} from "@echohello/protocol";

const PersistenceHandleSchema = z.object({
  provider: z.string().min(1),
  sessionId: z.string().min(1),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const PersistedSessionRecordSchema = z.object({
  version: z.literal(1).default(1),
  sessionId: z.string().min(1),
  projectId: z.string().min(1),
  workspaceId: z.string().min(1),
  cwd: z.string().min(1),
  providerId: z.string().min(1),
  modelId: z.string().optional(),
  modeId: z.string().optional(),
  role: SessionRoleSchema.default("standalone"),
  status: SessionStatusSchema.default("idle"),
  startedAt: z.number().int(),
  updatedAt: z.number().int(),
  parentSessionId: z.string().nullable().optional(),
  coordinatorSessionId: z.string().nullable().optional(),
  targetSessionId: z.string().nullable().optional(),
  forkCount: z.number().int().nonnegative().default(0),
  title: z.string().optional(),
  summary: z.string().optional(),
  ownership: SessionOwnershipSchema.optional(),
  policy: SessionPolicySchema.optional(),
  latestReport: WorkerReportSchema.optional(),
  ephemeral: z.boolean().optional(),
  handle: PersistenceHandleSchema.optional(),
});
export type PersistedSessionRecord = z.infer<typeof PersistedSessionRecordSchema>;

/**
 * Durable per-session record store under
 * `<supaplaneHome>/projects/<projectId>/sessions/<sessionId>.json`.
 *
 * Writes are atomic (`0o600` temp+rename) and serialized per session so
 * coordinators, workers, and reviewers survive daemon restarts and can be
 * lazily resumed when feedback arrives.
 */
export class SessionRecordStore {
  readonly #home: string;
  readonly #writeTails = new Map<string, Promise<void>>();
  readonly #projectBySession = new Map<string, string>();

  constructor(supaplaneHome: string) {
    this.#home = supaplaneHome;
  }

  recordPath(projectId: string, sessionId: string): string {
    return join(
      this.#home,
      "projects",
      sanitizeSegment(projectId),
      "sessions",
      `${sanitizeSegment(sessionId)}.json`,
    );
  }

  save(record: PersistedSessionRecord): Promise<void> {
    const validated = PersistedSessionRecordSchema.parse(record);
    this.#projectBySession.set(validated.sessionId, validated.projectId);
    const key = `${validated.projectId}:${validated.sessionId}`;
    const prev = this.#writeTails.get(key) ?? Promise.resolve();
    const next = prev
      .catch(() => undefined)
      .then(async () => {
        const target = this.recordPath(validated.projectId, validated.sessionId);
        await mkdir(dirname(target), { recursive: true, mode: 0o700 });
        const temp = `${target}.${randomUUID()}.tmp`;
        await writeFile(temp, JSON.stringify(validated, null, 2), { mode: 0o600, flag: "wx" });
        await rename(temp, target);
      });
    this.#writeTails.set(key, next);
    return next;
  }

  async load(projectId: string, sessionId: string): Promise<PersistedSessionRecord | null> {
    try {
      const raw = await readFile(this.recordPath(projectId, sessionId), "utf8");
      const record = PersistedSessionRecordSchema.parse(JSON.parse(raw));
      this.#projectBySession.set(record.sessionId, record.projectId);
      return record;
    } catch {
      return null;
    }
  }

  async findBySessionId(sessionId: string): Promise<PersistedSessionRecord | null> {
    const knownProject = this.#projectBySession.get(sessionId);
    if (knownProject !== undefined) {
      const loaded = await this.load(knownProject, sessionId);
      if (loaded !== null) return loaded;
    }
    const all = await this.listAll();
    return all.find((record) => record.sessionId === sessionId) ?? null;
  }

  async listByProject(projectId: string): Promise<PersistedSessionRecord[]> {
    const dir = join(this.#home, "projects", sanitizeSegment(projectId), "sessions");
    let entries: string[];
    try {
      entries = await readdir(dir);
    } catch {
      return [];
    }
    const records: PersistedSessionRecord[] = [];
    for (const entry of entries) {
      if (!entry.endsWith(".json")) continue;
      try {
        const raw = await readFile(join(dir, entry), "utf8");
        const parsed = PersistedSessionRecordSchema.parse(JSON.parse(raw));
        this.#projectBySession.set(parsed.sessionId, parsed.projectId);
        records.push(parsed);
      } catch {
        // Ignore unreadable or partially corrupted sidecar files.
      }
    }
    return records;
  }

  async listAll(): Promise<PersistedSessionRecord[]> {
    const projectsRoot = join(this.#home, "projects");
    let projectDirs: string[];
    try {
      projectDirs = await readdir(projectsRoot);
    } catch {
      return [];
    }
    const results: PersistedSessionRecord[] = [];
    for (const dir of projectDirs) {
      if (dir === "index.json" || dir.endsWith(".tmp")) continue;
      const list = await this.listByProject(dir);
      results.push(...list);
    }
    return results;
  }

  /**
   * Delete a record. Ordered behind any in-flight save for the same session so
   * a late `save()` can never resurrect a record an earlier `delete()` removed.
   */
  async delete(projectId: string, sessionId: string): Promise<void> {
    const key = `${projectId}:${sessionId}`;
    const prev = this.#writeTails.get(key) ?? Promise.resolve();
    const next = prev
      .catch(() => undefined)
      .then(async () => {
        this.#projectBySession.delete(sessionId);
        await rm(this.recordPath(projectId, sessionId), { force: true });
      });
    this.#writeTails.set(key, next);
    await next;
  }

  async flush(): Promise<void> {
    await Promise.allSettled([...this.#writeTails.values()]);
  }
}

/** Convert a persisted session record into a wire `SessionState`. */
export function persistedRecordToSessionState(
  record: PersistedSessionRecord,
  options: { normalizeDormant?: boolean } = {},
): SessionState {
  const status =
    options.normalizeDormant && (record.status === "running" || record.status === "waiting")
      ? "idle"
      : record.status;
  return {
    sessionId: record.sessionId,
    workspaceId: record.workspaceId,
    projectId: record.projectId,
    providerId: record.providerId,
    ...(record.modelId !== undefined ? { modelId: record.modelId } : {}),
    ...(record.modeId !== undefined ? { modeId: record.modeId } : {}),
    role: record.role,
    status,
    startedAt: record.startedAt,
    updatedAt: record.updatedAt,
    ...(record.parentSessionId !== undefined ? { parentSessionId: record.parentSessionId } : {}),
    ...(record.coordinatorSessionId !== undefined
      ? { coordinatorSessionId: record.coordinatorSessionId }
      : {}),
    ...(record.targetSessionId !== undefined ? { targetSessionId: record.targetSessionId } : {}),
    forkCount: record.forkCount,
    ...(record.title !== undefined ? { title: record.title } : {}),
    ...(record.summary !== undefined ? { summary: record.summary } : {}),
    ...(record.ownership !== undefined ? { ownership: record.ownership } : {}),
    ...(record.policy !== undefined ? { policy: record.policy } : {}),
    ...(record.latestReport !== undefined ? { latestReport: record.latestReport } : {}),
    ...(record.ephemeral !== undefined ? { ephemeral: record.ephemeral } : {}),
  };
}

function sanitizeSegment(value: string): string {
  const safe = value.replace(/[^a-zA-Z0-9._-]/g, "_");
  if (safe.length === 0 || safe === "." || safe === "..") {
    throw new DaemonError({
      code: "bad_request",
      message: `Invalid storage path segment: ${value}`,
    });
  }
  return safe;
}
