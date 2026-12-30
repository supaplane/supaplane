import {
  SessionMetadataRequestSchema,
  SessionMetadataSchema,
  type SessionMetadata,
  type SessionMetadataRequest,
} from "@echohello/protocol";

type Request = (serverId: string, args: unknown) => Promise<unknown>;

export function readVersions(raw: string | null): Record<string, number> {
  try {
    const data: unknown = JSON.parse(raw ?? "{}");
    if (data && typeof data === "object" && !Array.isArray(data)) {
      return Object.fromEntries(
        Object.entries(data).filter(
          ([id, time]) =>
            id && !Object.hasOwn(Object.prototype, id) && Number.isSafeInteger(time) && time >= 0,
        ),
      );
    }
  } catch {
    // Ignore malformed local data.
  }
  return {};
}

function load(
  serverId: string,
  key: string,
): { snapshot: SessionMetadata; pending: SessionMetadataRequest } {
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const data = JSON.parse(raw);
      return {
        snapshot: SessionMetadataSchema.parse(data.snapshot),
        pending: SessionMetadataRequestSchema.parse(data.pending),
      };
    }
    const reads = readVersions(localStorage.getItem(`supaplane:activity-reads:${serverId}`));
    const legacy = readVersions(localStorage.getItem(`supaplane:archive:${serverId}`));
    const archives = Object.fromEntries(
      Object.entries(legacy).map(([id, version]) => [id, { version, hidden: true }]),
    );
    const pending: SessionMetadataRequest = {};
    if (Object.keys(reads).length) pending.reads = reads;
    if (Object.keys(legacy).length) pending.legacy = legacy;
    return { snapshot: { reads, archives }, pending };
  } catch {
    return { snapshot: { reads: {}, archives: {} }, pending: {} };
  }
}

export class SessionMetadataClient {
  private readonly serverId: string;
  private readonly request: Request;
  private readonly key: string;
  private readonly listeners = new Set<() => void>();
  private snapshot: SessionMetadata;
  private pending: SessionMetadataRequest;
  private active: Promise<boolean> | undefined;

  constructor(serverId: string, request: Request) {
    this.serverId = serverId;
    this.request = request;
    this.key = `supaplane:session-metadata:${serverId}`;
    const saved = load(serverId, this.key);
    this.snapshot = saved.snapshot;
    this.pending = saved.pending;
  }

  getSnapshot = (): SessionMetadata => this.snapshot;

  subscribe = (notify: () => void): (() => void) => {
    this.listeners.add(notify);
    return (): void => {
      this.listeners.delete(notify);
    };
  };

  private save(snapshot = this.snapshot): boolean {
    try {
      localStorage.setItem(this.key, JSON.stringify({ snapshot, pending: this.pending }));
      return true;
    } catch {
      return false;
    }
  }

  private publish(next: SessionMetadata): void {
    this.snapshot = next;
    for (const listener of this.listeners) listener();
  }

  acknowledge = (times: Record<string, number>): void => {
    if (!this.serverId) return;
    const updates = Object.fromEntries(
      Object.entries(times).filter(([id, time]) => time > (this.snapshot.reads[id] ?? -1)),
    );
    if (!Object.keys(updates).length) return;
    this.pending = { ...this.pending, reads: { ...this.pending.reads, ...updates } };
    this.publish({ ...this.snapshot, reads: { ...this.snapshot.reads, ...updates } });
    this.save();
    void this.sync();
  };

  async change(id: string, version: number, hidden: boolean): Promise<boolean> {
    if (!this.serverId) return false;
    const entry = { version, hidden };
    this.pending = { ...this.pending, archives: { ...this.pending.archives, [id]: entry } };
    const ok = await this.sync();
    const current = this.snapshot.archives[id];
    return ok && current?.version === version && current.hidden === hidden;
  }

  sync = (): Promise<boolean> => {
    this.active ??= this.flush();
    return this.active;
  };

  private async flush(): Promise<boolean> {
    try {
      // Coalesce reads during a stream and never apply an older poll over a local edit.
      for (;;) {
        const sent = this.pending;
        // Each patch depends on which edits the preceding response acknowledged.
        // oxlint-disable-next-line no-await-in-loop
        const next = SessionMetadataSchema.parse(await this.request(this.serverId, sent));
        if (sent !== this.pending) {
          const archives = Object.fromEntries(
            Object.entries(this.pending.archives ?? {}).filter(
              ([id, entry]) => sent.archives?.[id] !== entry,
            ),
          );
          const reads = Object.fromEntries(
            Object.entries(this.pending.reads ?? {}).filter(
              ([id, time]) => time > (next.reads[id] ?? -1),
            ),
          );
          this.pending = { reads, archives };
          if (Object.keys(reads).length || Object.keys(archives).length) {
            this.publish({ reads: { ...next.reads, ...reads }, archives: next.archives });
            this.save();
            continue;
          }
        }
        this.pending = {};
        if (JSON.stringify(this.snapshot) !== JSON.stringify(next) || Object.keys(sent).length) {
          this.publish(next);
          this.save();
        }
        return true;
      }
    } catch {
      // Older daemons and disconnected renderers can still use the local library.
      if (!this.pending.archives || !Object.keys(this.pending.archives).length) return false;
      if (
        Object.entries(this.pending.archives).every(
          ([id, entry]) =>
            this.snapshot.archives[id]?.version === entry.version &&
            this.snapshot.archives[id]?.hidden === entry.hidden,
        )
      )
        return true;
      const next = {
        ...this.snapshot,
        archives: { ...this.snapshot.archives, ...this.pending.archives },
      };
      if (this.save(next)) {
        this.publish(next);
        return true;
      }
      delete this.pending.archives;
      return false;
    } finally {
      this.active = undefined;
    }
  }
}
