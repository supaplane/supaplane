import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  SupaplaneError,
  TranscriptHitSchema,
  TranscriptSearchArgsSchema,
  type AgentEvent,
  type TranscriptHit,
  type TranscriptSearchResult,
} from "@echohello/protocol";

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_MESSAGES = 2000;
const MAX_TEXT = 8192;
const MAX_STREAMS = 128;
const CHECKPOINT_MS = 1000;

function trimOldest(entries: Map<string, TranscriptHit>, limit: number): void {
  if (entries.size <= limit) return;
  const oldest = entries.keys().next().value;
  if (oldest !== undefined) entries.delete(oldest);
}

export class TranscriptHistory {
  readonly #file: string;
  readonly #messages = new Map<string, TranscriptHit>();
  readonly #streams = new Map<string, TranscriptHit>();
  readonly #serialized = new WeakMap<TranscriptHit, string>();
  #timer: NodeJS.Timeout | undefined;
  #dirty = false;

  constructor(home: string) {
    this.#file = join(home, "transcript-history.jsonl");
    try {
      const stat = lstatSync(this.#file);
      if (!stat.isFile() || stat.size > MAX_BYTES) return;
      for (const line of readFileSync(this.#file, "utf8").split("\n").slice(-MAX_MESSAGES)) {
        try {
          const hit = TranscriptHitSchema.parse(JSON.parse(line));
          this.#messages.set(hit.id, hit);
        } catch {
          // Preserve readable messages even if one record is corrupt.
        }
      }
    } catch {
      // A new or inaccessible history must not prevent daemon startup.
    }
  }

  prompt(sessionId: string, text: string): void {
    if (!text.trim() || !sessionId || sessionId.length > 256) return;
    this.#put({
      id: randomUUID(),
      sessionId,
      role: "user",
      ts: Date.now(),
      text: text.slice(0, MAX_TEXT),
    });
    this.flush();
  }

  observe(event: AgentEvent): void {
    const { sessionId } = event;
    if (!sessionId || sessionId.length > 256) return;
    if (
      event.type === "error" ||
      (event.type === "status" && ["idle", "error", "done"].includes(event.status))
    ) {
      for (const [key, hit] of this.#streams) {
        if (hit.sessionId === sessionId) this.#streams.delete(key);
      }
      this.flush();
      return;
    }
    if (event.type !== "message.delta" && event.type !== "message.final") return;
    if (event.type === "message.delta" ? event.reasoning : event.render) return;
    if (!event.text || event.partId.length > 512) return;
    this.#message(event);
  }

  #message(event: Extract<AgentEvent, { type: "message.delta" | "message.final" }>): void {
    const { sessionId, ts } = event;
    // Providers can reuse a part ID on the next turn. Only coalesce active streams.
    const key = JSON.stringify([sessionId, event.partId]);
    const previous = this.#streams.get(key);
    const delta = event.type === "message.delta";
    const prefix = delta ? (previous?.text ?? "") : "";
    if (prefix.length >= MAX_TEXT) return;
    const hit: TranscriptHit = {
      id: previous?.id ?? randomUUID(),
      sessionId,
      role: "assistant",
      ts,
      text: prefix + event.text.slice(0, MAX_TEXT - prefix.length),
    };
    this.#put(hit);
    if (delta) {
      this.#streams.set(key, hit);
      trimOldest(this.#streams, MAX_STREAMS);
      this.#timer ??= setTimeout(() => this.flush(), CHECKPOINT_MS).unref();
    } else {
      this.#streams.delete(key);
      this.flush();
    }
  }

  #put(hit: TranscriptHit): void {
    this.#messages.delete(hit.id);
    this.#messages.set(hit.id, hit);
    trimOldest(this.#messages, MAX_MESSAGES);
    this.#dirty = true;
  }

  flush(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    if (!this.#dirty) return;
    const lines: string[] = [];
    let bytes = 0;
    for (const hit of [...this.#messages.values()].reverse()) {
      const line = this.#serialized.get(hit) ?? JSON.stringify(hit);
      this.#serialized.set(hit, line);
      bytes += Buffer.byteLength(line) + 1;
      if (bytes > MAX_BYTES) this.#messages.delete(hit.id);
      else lines.push(line);
    }
    const temp = `${this.#file}.${randomUUID()}.tmp`;
    try {
      mkdirSync(dirname(this.#file), { recursive: true, mode: 0o700 });
      writeFileSync(temp, lines.reverse().join("\n"), { mode: 0o600, flag: "wx" });
      renameSync(temp, this.#file);
      this.#dirty = false;
    } catch {
      // Keep search available in memory and retry on the next flush.
      try {
        rmSync(temp, { force: true });
      } catch {
        // A read-only directory can also prevent cleanup.
      }
    }
  }

  request(args: unknown): TranscriptSearchResult {
    const parsed = TranscriptSearchArgsSchema.safeParse(args);
    if (!parsed.success) {
      throw new SupaplaneError({ code: "bad_request", message: "Invalid transcript search" });
    }
    const words = parsed.data.query.toLowerCase().split(/\s+/);
    const hits: TranscriptHit[] = [];
    for (const hit of [...this.#messages.values()].reverse()) {
      const text = hit.text.toLowerCase();
      if (words.every((word) => text.includes(word))) hits.push(hit);
      if (hits.length === parsed.data.limit) break;
    }
    return { hits };
  }
}
