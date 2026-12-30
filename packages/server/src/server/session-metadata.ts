import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  SessionMetadataRequestSchema,
  SessionMetadataSchema,
  type SessionMetadata,
  type SessionMetadataRequest,
} from "@echohello/protocol";

export class SessionMetadataStore {
  private readonly file: string;
  private snapshot?: SessionMetadata;

  constructor(home: string) {
    this.file = join(home, "session-metadata.json");
  }

  request(args: unknown): SessionMetadata {
    const patch = SessionMetadataRequestSchema.parse(args);
    this.snapshot ??= existsSync(this.file)
      ? SessionMetadataSchema.parse(JSON.parse(readFileSync(this.file, "utf8")))
      : { reads: {}, archives: {} };
    if (!patch.reads && !patch.archives && !patch.legacy) return this.snapshot;

    const next = this.merge(this.snapshot, patch);
    if (next !== this.snapshot) {
      const tmp = `${this.file}.${randomUUID()}.tmp`;
      try {
        writeFileSync(tmp, JSON.stringify(next), { flag: "wx", mode: 0o600 });
        renameSync(tmp, this.file);
        this.snapshot = next;
      } finally {
        rmSync(tmp, { force: true });
      }
    }
    return this.snapshot;
  }

  private merge(snapshot: SessionMetadata, patch: SessionMetadataRequest): SessionMetadata {
    const reads = { ...snapshot.reads };
    const archives = { ...snapshot.archives };
    let changed = false;
    for (const [id, time] of Object.entries(patch.reads ?? {})) {
      if (time <= (reads[id] ?? -1)) continue;
      reads[id] = time;
      changed = true;
    }
    for (const [id, version] of Object.entries(patch.legacy ?? {})) {
      if (version <= (archives[id]?.version ?? -1)) continue;
      archives[id] = { version, hidden: true };
      changed = true;
    }
    for (const [id, next] of Object.entries(patch.archives ?? {})) {
      const current = archives[id];
      if (current && current.version > next.version) continue;
      if (current?.version === next.version && current.hidden === next.hidden) continue;
      archives[id] = next;
      changed = true;
    }
    return changed ? { reads, archives } : snapshot;
  }
}
