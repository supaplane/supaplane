import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CONTEXT_ENTRY_ID_PATTERN,
  CONTEXT_LIMITS,
  ContextBootPreambleSchema,
  ContextChangedEventSchema,
  ContextMutationResultSchema,
  type ContextEntryMeta,
} from "@echohello/protocol";

import { assertContextRpcAllowed, allowedContextRpcsForRole } from "./project-context-acl.js";
import { scanContextSecrets } from "./project-context-secret-guard.js";
import { ProjectContextStore } from "./project-context-store.js";

const PROJECT_ID = "prj_contexttest01";
const AWS_KEY = "AKIAIOSFODNN7EXAMPLE";
const GITHUB_TOKEN = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";

interface CaughtError {
  code?: string;
  message: string;
  details?: unknown;
}

async function rejection(promise: Promise<unknown>): Promise<CaughtError> {
  let caught: unknown;
  try {
    await promise;
  } catch (err) {
    caught = err;
  }
  if (caught === undefined) throw new Error("expected the operation to reject");
  const error = caught as { code?: string; message: string; details?: unknown };
  return {
    message: error.message,
    ...(error.code !== undefined ? { code: error.code } : {}),
    ...(error.details !== undefined ? { details: error.details } : {}),
  };
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

async function initRepo(dir: string): Promise<void> {
  git(dir, "init");
  git(dir, "config", "user.email", "context@example.com");
  git(dir, "config", "user.name", "Context Test");
  git(dir, "config", "commit.gpgsign", "false");
  await writeFile(join(dir, "README.md"), "# fixture\n", "utf8");
  git(dir, "add", ".");
  git(dir, "commit", "-m", "init");
}

async function createEntry(
  store: ProjectContextStore,
  overrides: {
    kind?: "decision" | "research" | "convention" | "artifact";
    title?: string;
    summary?: string;
    body?: string;
    tags?: string[];
    pinned?: boolean;
    redactSecrets?: boolean;
  } = {},
): Promise<ContextEntryMeta> {
  const result = await store.request("context.create", {
    projectId: PROJECT_ID,
    kind: overrides.kind ?? "decision",
    title: overrides.title ?? "Use Postgres for the ledger",
    summary: overrides.summary ?? "Chosen after benchmarking SQLite at 10k writes/s.",
    body: overrides.body ?? "## Decision\n\nUse Postgres.\n",
    tags: overrides.tags ?? ["storage"],
    pinned: overrides.pinned ?? false,
    ...(overrides.redactSecrets === undefined ? {} : { redactSecrets: overrides.redactSecrets }),
  });
  const meta = result.entry;
  if (meta === null) throw new Error("create returned no entry metadata");
  return meta;
}

describe("ProjectContextStore", () => {
  let homeDir: string;
  let repoDir: string;
  let worktreeRoot: string;
  let store: ProjectContextStore;

  beforeEach(async () => {
    homeDir = await mkdtemp(join(tmpdir(), "supaplane-ctx-home-"));
    repoDir = await mkdtemp(join(tmpdir(), "supaplane-ctx-repo-"));
    worktreeRoot = await mkdtemp(join(tmpdir(), "supaplane-ctx-wt-"));
    await initRepo(repoDir);
    store = new ProjectContextStore({ supaplaneHome: homeDir });
  });

  afterEach(async () => {
    await rm(homeDir, { recursive: true, force: true });
    await rm(repoDir, { recursive: true, force: true });
    await rm(worktreeRoot, { recursive: true, force: true });
  });

  it("persists entries outside git with 0600 files and leaves worktrees clean", async () => {
    const workerPath = join(worktreeRoot, "worker-a");
    git(repoDir, "worktree", "add", workerPath, "-b", "worker/a");

    const meta = await createEntry(store, { pinned: true });

    const contextDir = store.contextDir(PROJECT_ID);
    expect(contextDir.startsWith(repoDir)).toBe(false);
    expect(contextDir.startsWith(workerPath)).toBe(false);
    expect(contextDir).toBe(join(homeDir, "projects", PROJECT_ID, "context"));
    expect(CONTEXT_ENTRY_ID_PATTERN.test(meta.entryId)).toBe(true);
    expect(meta.version).toBe(1);
    expect(meta.revision).toBe(1);
    expect(meta.etag.startsWith("sha256:")).toBe(true);

    const entryStat = await stat(store.entryPath(PROJECT_ID, meta.entryId));
    const indexStat = await stat(store.indexPath(PROJECT_ID));
    expect(entryStat.mode & 0o777).toBe(0o600);
    expect(indexStat.mode & 0o777).toBe(0o600);

    const envelope = JSON.parse(
      await readFile(store.entryPath(PROJECT_ID, meta.entryId), "utf8"),
    ) as {
      version: number;
      entry: { body: string };
    };
    expect(envelope.version).toBe(1);
    expect(envelope.entry.body).toContain("Use Postgres");

    expect(git(repoDir, "status", "--porcelain").trim()).toBe("");
    expect(git(workerPath, "status", "--porcelain").trim()).toBe("");
    expect(git(repoDir, "diff", "--stat").trim()).toBe("");
  });

  it("serializes concurrent writes across store instances without losing entries", async () => {
    const other = new ProjectContextStore({ supaplaneHome: homeDir });
    const writes: Promise<unknown>[] = [];
    for (let index = 0; index < 8; index += 1) {
      const target = index % 2 === 0 ? store : other;
      writes.push(
        target.request("context.create", {
          projectId: PROJECT_ID,
          kind: "research",
          title: `Digest ${index}`,
          summary: `Summary ${index}`,
          body: `Body ${index}\n`,
          tags: ["digest"],
        }),
      );
    }
    await Promise.all(writes);

    const listed = await store.request("context.list", { projectId: PROJECT_ID });
    expect(listed.entries).toHaveLength(8);
    expect(new Set(listed.entries.map((meta) => meta.entryId)).size).toBe(8);
    expect(listed.projectRevision).toBe(8);
    const revisions = listed.entries.map((meta) => meta.revision).sort((a, b) => a - b);
    expect(revisions).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(git(repoDir, "status", "--porcelain").trim()).toBe("");
  });

  it("recovers stale locks safely across store instances", async () => {
    const other = new ProjectContextStore({ supaplaneHome: homeDir });
    await createEntry(store, { title: "Initial" });
    await writeFile(
      store.lockPath(PROJECT_ID),
      JSON.stringify({ token: randomUUID(), pid: 999_999, acquiredAt: Date.now() - 10_000 }),
      "utf8",
    );
    const old = new Date(Date.now() - 10_000);
    await utimes(store.lockPath(PROJECT_ID), old, old);

    await Promise.all([
      createEntry(store, { title: "From first daemon" }),
      createEntry(other, { title: "From second daemon" }),
    ]);
    const listed = await store.request("context.list", { projectId: PROJECT_ID });
    expect(listed.entries).toHaveLength(3);
    expect(listed.entries.map((entry) => entry.revision).sort((a, b) => a - b)).toEqual([1, 2, 3]);
    expect(await stat(store.lockPath(PROJECT_ID)).catch(() => null)).toBeNull();
  });

  it("enforces optimistic concurrency on concurrent updates and deletes", async () => {
    const meta = await createEntry(store);

    const attempts = await Promise.allSettled([
      store.request("context.update", {
        projectId: PROJECT_ID,
        entryId: meta.entryId,
        expectedVersion: 1,
        patch: { body: "first\n" },
      }),
      store.request("context.update", {
        projectId: PROJECT_ID,
        entryId: meta.entryId,
        expectedVersion: 1,
        patch: { body: "second\n" },
      }),
      store.request("context.update", {
        projectId: PROJECT_ID,
        entryId: meta.entryId,
        expectedVersion: 1,
        patch: { body: "third\n" },
      }),
    ]);
    const fulfilled = attempts.filter((attempt) => attempt.status === "fulfilled");
    const rejected = attempts.filter((attempt) => attempt.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(2);

    const stale = await rejection(
      store.request("context.update", {
        projectId: PROJECT_ID,
        entryId: meta.entryId,
        expectedVersion: 1,
        patch: { body: "stale\n" },
      }),
    );
    expect(stale.code).toBe("conflict");
    const details = stale.details as {
      currentVersion: number;
      currentEtag: string;
      currentMeta: ContextEntryMeta;
    };
    expect(details.currentVersion).toBe(2);
    expect(details.currentEtag).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(details.currentEtag).not.toBe(meta.etag);
    expect(details.currentMeta.version).toBe(2);
    expect(JSON.stringify(details)).not.toContain("body");

    const staleDelete = await rejection(
      store.request("context.delete", {
        projectId: PROJECT_ID,
        entryId: meta.entryId,
        expectedVersion: 1,
      }),
    );
    expect(staleDelete.code).toBe("conflict");

    const etagMismatch = await rejection(
      store.request("context.update", {
        projectId: PROJECT_ID,
        entryId: meta.entryId,
        expectedVersion: 2,
        expectedEtag: meta.etag,
        patch: { title: "Nope" },
      }),
    );
    expect(etagMismatch.code).toBe("conflict");

    const deleted = await store.request("context.delete", {
      projectId: PROJECT_ID,
      entryId: meta.entryId,
      expectedVersion: 2,
    });
    expect(deleted.entry).toBeNull();
    expect(deleted.change.op).toBe("delete");
    expect(deleted.change.meta).toBeNull();
  });

  it("rejects secrets by default and redacts on request without echoing values", async () => {
    const body = `Deploy notes\n\nAWS key ${AWS_KEY} and token ${GITHUB_TOKEN}\n`;
    const rejected = await rejection(
      store.request("context.create", {
        projectId: PROJECT_ID,
        kind: "artifact",
        title: "Deploy runbook",
        summary: "How we deploy",
        body,
        tags: [],
      }),
    );
    expect(rejected.code).toBe("bad_request");
    expect(JSON.stringify(rejected)).not.toContain(AWS_KEY);
    expect(JSON.stringify(rejected)).not.toContain(GITHUB_TOKEN);
    const details = rejected.details as {
      reason: string;
      violations: { ruleId: string; field: string }[];
    };
    expect(details.reason).toBe("secret_detected");
    expect(details.violations.some((violation) => violation.ruleId === "aws_access_key_id")).toBe(
      true,
    );
    expect(await readdir(store.entriesDir(PROJECT_ID)).catch(() => [])).toEqual([]);

    const redacted = await store.request("context.create", {
      projectId: PROJECT_ID,
      kind: "artifact",
      title: "Deploy runbook",
      summary: "How we deploy",
      body,
      tags: [],
      redactSecrets: true,
    });
    expect(redacted.warnings.length).toBeGreaterThan(0);
    expect(redacted.warnings.every((warning) => warning.count > 0)).toBe(true);

    const stored = await store.request("context.read", {
      projectId: PROJECT_ID,
      entryId: redacted.entry?.entryId ?? "",
    });
    expect(stored.entry?.body).toContain("[REDACTED:aws_access_key_id]");
    expect(stored.entry?.body).not.toContain(AWS_KEY);
    expect(stored.entry?.body).not.toContain(GITHUB_TOKEN);
    const rawFile = await readFile(
      store.entryPath(PROJECT_ID, redacted.entry?.entryId ?? ""),
      "utf8",
    );
    expect(rawFile).not.toContain(AWS_KEY);

    const scan = scanContextSecrets({
      title: "keys",
      summary: "https://user:hunter2@example.com/repo",
      body: "-----BEGIN RSA PRIVATE KEY-----\nabc\n",
    });
    expect(scan.violations.map((violation) => violation.ruleId)).toContain("pem_private_key");
    expect(scan.violations.map((violation) => violation.ruleId)).toContain("uri_credentials");
    expect(scan.redacted.body).toContain("[REDACTED:pem_private_key]");
    expect(scan.redacted.body).not.toContain("abc");
    expect(JSON.stringify(scan.violations)).not.toContain("hunter2");

    const pemBody =
      "-----BEGIN RSA PRIVATE KEY-----\nMII_SECRET_KEY_BODY\n-----END RSA PRIVATE KEY-----\n";
    const pem = await store.request("context.create", {
      projectId: PROJECT_ID,
      kind: "artifact",
      title: "PEM and tag guard",
      summary: "",
      body: pemBody,
      tags: [GITHUB_TOKEN],
      redactSecrets: true,
    });
    expect(pem.warnings.some((warning) => warning.field === "tags")).toBe(true);
    expect(pem.entry?.tags).toEqual(["[REDACTED:github_token]"]);
    const pemRaw = await readFile(store.entryPath(PROJECT_ID, pem.entry?.entryId ?? ""), "utf8");
    expect(pemRaw).not.toContain("MII_SECRET_KEY_BODY");
    expect(pemRaw).not.toContain(GITHUB_TOKEN);
    expect(pemRaw).toContain("[REDACTED:pem_private_key]");
  });

  it("enforces size and count limits before persisting", async () => {
    const oversize = await rejection(
      store.request("context.create", {
        projectId: PROJECT_ID,
        kind: "research",
        title: "Too big",
        summary: "",
        body: "a".repeat(CONTEXT_LIMITS.bodyMaxBytes + 1),
        tags: [],
      }),
    );
    expect(oversize.code).toBe("bad_request");

    const multibyte = await rejection(
      store.request("context.create", {
        projectId: PROJECT_ID,
        kind: "research",
        title: "Too big in bytes",
        summary: "",
        body: "é".repeat(40_000),
        tags: [],
      }),
    );
    expect(multibyte.code).toBe("bad_request");

    const tooManyTags = await rejection(
      store.request("context.create", {
        projectId: PROJECT_ID,
        kind: "research",
        title: "Too many tags",
        summary: "",
        body: "ok\n",
        tags: Array.from({ length: CONTEXT_LIMITS.maxTags + 1 }, (_value, index) => `t${index}`),
      }),
    );
    expect(tooManyTags.code).toBe("bad_request");

    const longTitle = await rejection(
      store.request("context.create", {
        projectId: PROJECT_ID,
        kind: "research",
        title: "x".repeat(CONTEXT_LIMITS.titleMaxChars + 1),
        summary: "",
        body: "ok\n",
        tags: [],
      }),
    );
    expect(longTitle.code).toBe("bad_request");

    const escaped = await rejection(
      store.request("context.read", { projectId: PROJECT_ID, entryId: "../../etc/passwd" }),
    );
    expect(escaped.code).toBe("bad_request");
    const escapedProject = await rejection(
      store.request("context.list", { projectId: "../escape" }),
    );
    expect(escapedProject.code).toBe("bad_request");

    expect(await readdir(store.entriesDir(PROJECT_ID)).catch(() => [])).toEqual([]);
  }, 30_000);

  it("caps a project at the entry limit", async () => {
    for (let index = 0; index < CONTEXT_LIMITS.maxEntries; index += 1) {
      await createEntry(store, { title: `Entry ${index}`, body: `body ${index}\n` });
    }
    const overflow = await rejection(createEntry(store, { title: "one too many" }));
    expect(overflow.code).toBe("bad_request");
    expect((overflow.details as { reason: string }).reason).toBe("limit_exceeded");

    const listed = await store.request("context.list", { projectId: PROJECT_ID });
    expect(listed.entries).toHaveLength(CONTEXT_LIMITS.maxEntries);
  }, 120_000);

  it("survives a daemon restart", async () => {
    const meta = await createEntry(store, { pinned: true });
    await store.request("context.update", {
      projectId: PROJECT_ID,
      entryId: meta.entryId,
      expectedVersion: 1,
      patch: { body: "updated body\n" },
    });

    const restarted = new ProjectContextStore({ supaplaneHome: homeDir });
    const listed = await restarted.request("context.list", { projectId: PROJECT_ID });
    expect(listed.entries).toHaveLength(1);
    expect(listed.projectRevision).toBe(2);
    expect(listed.entries[0]?.version).toBe(2);

    const read = await restarted.request("context.read", {
      projectId: PROJECT_ID,
      entryId: meta.entryId,
    });
    expect(read.entry?.body).toBe("updated body\n");

    const next = await restarted.request("context.update", {
      projectId: PROJECT_ID,
      entryId: meta.entryId,
      expectedVersion: 2,
      patch: { summary: "still alive" },
    });
    expect(next.entry?.version).toBe(3);
    expect(next.projectRevision).toBe(3);
  });

  it("rebuilds a missing or corrupt index deterministically from entries", async () => {
    const first = await createEntry(store, { title: "Alpha", body: "alpha\n" });
    const second = await createEntry(store, { title: "Beta", body: "beta\n" });
    await createEntry(store, { title: "Gamma", body: "gamma\n" });

    await rm(store.indexPath(PROJECT_ID), { force: true });
    const rebuilt = new ProjectContextStore({ supaplaneHome: homeDir });
    const listed = await rebuilt.request("context.list", { projectId: PROJECT_ID });
    expect(listed.entries).toHaveLength(3);
    expect(listed.projectRevision).toBe(3);
    const firstRebuild = await readFile(store.indexPath(PROJECT_ID), "utf8");

    await writeFile(store.indexPath(PROJECT_ID), "{ not json", "utf8");
    const afterCorrupt = new ProjectContextStore({ supaplaneHome: homeDir });
    const relisted = await afterCorrupt.request("context.list", { projectId: PROJECT_ID });
    const relistedIds = relisted.entries.map((meta) => meta.entryId);
    const sortedRelisted = [...relisted.entries]
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        if (a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt;
        return a.entryId < b.entryId ? -1 : a.entryId > b.entryId ? 1 : 0;
      })
      .map((meta) => meta.entryId);
    expect(relistedIds).toEqual(sortedRelisted);
    expect(relisted.entries).toHaveLength(3);

    await rm(store.indexPath(PROJECT_ID), { force: true });
    const secondRebuild = new ProjectContextStore({ supaplaneHome: homeDir });
    await secondRebuild.request("context.list", { projectId: PROJECT_ID });
    expect(await readFile(store.indexPath(PROJECT_ID), "utf8")).toBe(firstRebuild);

    // An unreadable entry file is skipped rather than crashing the rebuild.
    await writeFile(store.entryPath(PROJECT_ID, second.entryId), "{ broken", "utf8");
    await rm(store.indexPath(PROJECT_ID), { force: true });
    const afterBrokenEntry = new ProjectContextStore({ supaplaneHome: homeDir });
    const survivors = await afterBrokenEntry.request("context.list", { projectId: PROJECT_ID });
    const survivorIds = survivors.entries.map((meta) => meta.entryId);
    expect(survivorIds).toHaveLength(2);
    expect(survivorIds).toContain(first.entryId);
    expect(survivorIds).not.toContain(second.entryId);
  }, 30_000);

  it("supports delta sync, tombstones and ifNoneMatch etags", async () => {
    const alpha = await createEntry(store, { title: "Alpha", body: "alpha\n" });
    const beta = await createEntry(store, { title: "Beta", body: "beta\n" });
    const updated = await store.request("context.update", {
      projectId: PROJECT_ID,
      entryId: alpha.entryId,
      expectedVersion: 1,
      patch: { body: "alpha v2\n" },
    });
    const deleted = await store.request("context.delete", {
      projectId: PROJECT_ID,
      entryId: beta.entryId,
      expectedVersion: 1,
    });
    expect(ContextMutationResultSchema.parse(deleted).change.op).toBe("delete");
    expect(
      ContextChangedEventSchema.parse({ kind: "context_changed", change: deleted.change }),
    ).toBeTruthy();
    expect(Object.keys(deleted.change)).not.toContain("body");

    const full = await store.request("context.list", { projectId: PROJECT_ID });
    expect(full.entries.map((meta) => meta.entryId)).toEqual([alpha.entryId]);
    expect(full.deletedIds).toEqual([beta.entryId]);
    expect(full.projectRevision).toBe(4);

    const delta = await store.request("context.list", { projectId: PROJECT_ID, sinceRevision: 1 });
    expect(delta.entries.map((meta) => meta.entryId)).toEqual([alpha.entryId]);
    expect(delta.entries[0]?.version).toBe(2);
    expect(delta.deletedIds).toEqual([beta.entryId]);

    const empty = await store.request("context.list", { projectId: PROJECT_ID, sinceRevision: 4 });
    expect(empty.entries).toEqual([]);
    expect(empty.deletedIds).toEqual([]);

    const currentEtag = updated.entry?.etag ?? "";
    const notModified = await store.request("context.read", {
      projectId: PROJECT_ID,
      entryId: alpha.entryId,
      ifNoneMatch: currentEtag,
    });
    expect(notModified.notModified).toBe(true);
    expect(notModified.entry).toBeNull();

    const stale = await store.request("context.read", {
      projectId: PROJECT_ID,
      entryId: alpha.entryId,
      ifNoneMatch: alpha.etag,
    });
    expect(stale.notModified).toBe(false);
    expect(stale.entry?.body).toBe("alpha v2\n");

    const searched = await store.request("context.search", {
      projectId: PROJECT_ID,
      query: "alpha v2",
      kinds: ["decision"],
      limit: 5,
    });
    expect(searched.entries.map((meta) => meta.entryId)).toEqual([alpha.entryId]);
    expect(searched.truncated).toBe(false);

    const missing = await store.request("context.search", {
      projectId: PROJECT_ID,
      query: "nothing matches this",
    });
    expect(missing.entries).toEqual([]);
  });

  it("keeps tombstones and revision floors across corrupt indexes and asks old deltas to resync", async () => {
    const alpha = await createEntry(store, { title: "Alpha" });
    const beta = await createEntry(store, { title: "Beta" });
    const betaEnvelope = await readFile(store.entryPath(PROJECT_ID, beta.entryId), "utf8");
    const deleted = await store.request("context.delete", {
      projectId: PROJECT_ID,
      entryId: beta.entryId,
      expectedVersion: 1,
    });

    // Simulate a crash after the durable tombstone but before the body unlink.
    await writeFile(store.entryPath(PROJECT_ID, beta.entryId), betaEnvelope, "utf8");
    await writeFile(store.indexPath(PROJECT_ID), "{ broken", "utf8");
    const restarted = new ProjectContextStore({ supaplaneHome: homeDir });
    const listed = await restarted.request("context.list", { projectId: PROJECT_ID });
    expect(listed.entries.map((entry) => entry.entryId)).toEqual([alpha.entryId]);
    expect(listed.deletedIds).toEqual([beta.entryId]);
    expect(listed.projectRevision).toBe(deleted.projectRevision);

    const state = JSON.parse(await readFile(restarted.statePath(PROJECT_ID), "utf8")) as {
      droppedDeletesThrough: number;
    };
    state.droppedDeletesThrough = deleted.projectRevision;
    await writeFile(restarted.statePath(PROJECT_ID), JSON.stringify(state), "utf8");
    await rm(restarted.indexPath(PROJECT_ID), { force: true });
    const oldDelta = await restarted.request("context.list", {
      projectId: PROJECT_ID,
      sinceRevision: deleted.projectRevision - 1,
    });
    expect(oldDelta.truncated).toBe(true);
    const currentDelta = await restarted.request("context.list", {
      projectId: PROJECT_ID,
      sinceRevision: deleted.projectRevision,
    });
    expect(currentDelta.truncated).toBe(false);

    const next = await createEntry(restarted, { title: "After recovery" });
    expect(next.revision).toBe(deleted.projectRevision + 1);
  });

  it("repairs stale cached etags, revisions and totals before conditional reads", async () => {
    const meta = await createEntry(store, { body: "authoritative body\n" });
    const cached = JSON.parse(await readFile(store.indexPath(PROJECT_ID), "utf8")) as {
      projectRevision: number;
      totalBytes: number;
      entries: { etag: string; version: number; bytes: number; revision: number }[];
    };
    const staleEtag = `sha256:${"0".repeat(64)}`;
    cached.projectRevision = 999;
    cached.totalBytes = 999;
    cached.entries[0]!.etag = staleEtag;
    cached.entries[0]!.version = 99;
    cached.entries[0]!.bytes = 999;
    cached.entries[0]!.revision = 999;
    await writeFile(store.indexPath(PROJECT_ID), JSON.stringify(cached), "utf8");

    const restarted = new ProjectContextStore({ supaplaneHome: homeDir });
    const read = await restarted.request("context.read", {
      projectId: PROJECT_ID,
      entryId: meta.entryId,
      ifNoneMatch: staleEtag,
    });
    expect(read.notModified).toBe(false);
    expect(read.entry?.body).toBe("authoritative body\n");
    expect(read.entry?.etag).toBe(meta.etag);
    expect(read.projectRevision).toBe(1);
    const listed = await restarted.request("context.list", { projectId: PROJECT_ID });
    expect(listed.projectRevision).toBe(1);
    expect(listed.totalBytes).toBe(new TextEncoder().encode("authoritative body\n").length);
  });

  it("bounds the boot preamble without replaying transcripts", async () => {
    const bigBody = "x".repeat(8_000);
    for (let index = 0; index < 40; index += 1) {
      await createEntry(store, {
        title: `Entry ${index}`,
        summary: `Summary ${index} `.repeat(10),
        body: bigBody,
        pinned: index < 6,
      });
    }

    const boot = await store.boot(PROJECT_ID);
    expect(ContextBootPreambleSchema.parse(boot)).toBeTruthy();
    expect(boot.catalog.length).toBeLessThanOrEqual(CONTEXT_LIMITS.bootCatalogMaxEntries);
    expect(boot.bytes).toBeLessThanOrEqual(CONTEXT_LIMITS.bootPreambleMaxBytes);
    expect(boot.truncated).toBe(true);
    expect(boot.entryCount).toBe(40);
    expect(boot.catalog[0]?.pinned).toBe(true);
    expect(boot.preamble).toContain("context.search");
    expect(boot.preamble).toContain("context.read");
    expect(boot.preamble).not.toContain("coordinator transcript");
    const pinnedBytes = boot.pinned.reduce(
      (sum, entry) => sum + new TextEncoder().encode(entry.body).length,
      0,
    );
    expect(pinnedBytes).toBeLessThanOrEqual(CONTEXT_LIMITS.bootPinnedBodyMaxBytes);

    const emptyHome = await mkdtemp(join(tmpdir(), "supaplane-ctx-empty-"));
    const emptyBoot = await new ProjectContextStore({ supaplaneHome: emptyHome }).boot(PROJECT_ID);
    expect(emptyBoot.catalog).toEqual([]);
    expect(emptyBoot.pinned).toEqual([]);
    expect(emptyBoot.truncated).toBe(false);
    expect(emptyBoot.bytes).toBeLessThanOrEqual(CONTEXT_LIMITS.bootPreambleMaxBytes);
    const phantomStore = new ProjectContextStore({ supaplaneHome: emptyHome });
    await phantomStore.request("context.list", { projectId: PROJECT_ID });
    expect(await stat(phantomStore.contextDir(PROJECT_ID)).catch(() => null)).toBeNull();
    await rm(emptyHome, { recursive: true, force: true });
  }, 60_000);

  it("scopes role access to the caller's project", async () => {
    const worker = { sessionId: "ses_worker", projectId: PROJECT_ID, role: "worker" as const };
    const reviewer = {
      sessionId: "ses_reviewer",
      projectId: PROJECT_ID,
      role: "reviewer" as const,
    };
    const coordinator = {
      sessionId: "ses_coordinator",
      projectId: PROJECT_ID,
      role: "coordinator" as const,
    };

    for (const grant of [worker, coordinator]) {
      expect(() =>
        assertContextRpcAllowed(grant, "context.create", {
          projectId: PROJECT_ID,
          sessionId: grant.sessionId,
        }),
      ).not.toThrow();
      expect(() =>
        assertContextRpcAllowed(grant, "context.read", { projectId: PROJECT_ID }),
      ).not.toThrow();
    }
    expect(() =>
      assertContextRpcAllowed(reviewer, "context.read", { projectId: PROJECT_ID }),
    ).not.toThrow();

    const reviewerWrite = await rejection(
      Promise.resolve().then(() =>
        assertContextRpcAllowed(reviewer, "context.update", { projectId: PROJECT_ID }),
      ),
    );
    expect(reviewerWrite.code).toBe("forbidden");

    const crossProject = await rejection(
      Promise.resolve().then(() =>
        assertContextRpcAllowed(worker, "context.list", { projectId: "prj_other" }),
      ),
    );
    expect(crossProject.code).toBe("forbidden");

    for (const malformed of [undefined, null, [], {}, { projectId: 42 }]) {
      expect(() => assertContextRpcAllowed(worker, "context.list", malformed)).toThrow();
    }
    expect(() =>
      assertContextRpcAllowed(worker, "context.create", {
        projectId: PROJECT_ID,
        sessionId: "ses_someone_else",
      }),
    ).toThrow();
    expect(() =>
      assertContextRpcAllowed(worker, "context.create", { projectId: PROJECT_ID }),
    ).toThrow();

    expect(allowedContextRpcsForRole("reviewer")).toEqual([
      "context.list",
      "context.search",
      "context.read",
    ]);
    expect(allowedContextRpcsForRole("standalone")).toEqual([]);
  });
});
