import { appendFileSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TranscriptHistory } from "./transcript-history.js";

describe("TranscriptHistory", () => {
  let home: string;
  let file: string;
  const base = { sessionId: "retired", partId: "msg", ts: 100 };

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "supaplane-history-"));
    file = join(home, "transcript-history.jsonl");
  });
  afterEach(() => {
    vi.useRealTimers();
    rmSync(home, { recursive: true, force: true });
  });

  it("finds saved prompts and replies without a live session, newest first", () => {
    const history = new TranscriptHistory(home);
    history.prompt("retired", "Find the green package");
    history.observe({ ...base, type: "message.delta", text: "partial" });
    history.observe({ ...base, type: "message.final", text: "Package is GREEN" });
    expect(statSync(file).mode.toString(8).slice(-3)).toBe("600");
    appendFileSync(file, "\nbroken\n");
    const restarted = new TranscriptHistory(home);
    expect(restarted.request({ query: " green   Package " }).hits).toMatchObject([
      { sessionId: "retired", role: "assistant", text: "Package is GREEN" },
      { sessionId: "retired", role: "user", text: "Find the green package" },
    ]);
    expect(restarted.request({ query: "partial" }).hits).toEqual([]);
    expect(restarted.request({ query: "green", limit: 1 }).hits).toHaveLength(1);
  });

  it("checkpoints streams and separates turns that reuse a part ID", () => {
    vi.useFakeTimers();
    const history = new TranscriptHistory(home);
    const delta = { ...base, type: "message.delta" } as const;
    history.observe({ ...delta, text: "First " });
    history.observe({ ...delta, text: "answer" });
    vi.advanceTimersByTime(1000);
    expect(new TranscriptHistory(home).request({ query: "First answer" }).hits).toHaveLength(1);
    history.observe({ ...base, type: "status", status: "idle" });
    history.observe({ ...delta, text: "Next answer" });
    history.observe({ ...base, type: "status", status: "done" });
    expect(
      new TranscriptHistory(home).request({ query: "answer" }).hits.map((h) => h.text),
    ).toEqual(["Next answer", "First answer"]);
  });

  it("never indexes reasoning, tools, permissions, errors or generated HTML", () => {
    const history = new TranscriptHistory(home);
    const tool = { ...base, toolCallId: "id" };
    history.observe({ ...base, type: "message.delta", text: "secret", reasoning: true });
    history.observe({ ...tool, type: "tool.start", name: "secret", input: "secret" });
    history.observe({ ...tool, type: "tool.progress", progress: "secret" });
    history.observe({ ...tool, type: "tool.result", output: "secret", durationMs: 1 });
    history.observe({
      ...base,
      type: "permission_request",
      requestId: "id",
      reason: "secret",
      payload: "secret",
    });
    history.observe({ ...base, type: "error", code: "internal", message: "secret" });
    history.observe({
      ...base,
      type: "message.final",
      text: "secret",
      render: { title: "secret", html: "<p>secret</p>", fallback: "secret" },
    });
    history.observe({ ...base, type: "message.final", text: "public" });
    expect(history.request({ query: "secret" }).hits).toEqual([]);
    expect(readFileSync(file, "utf8")).not.toContain("secret");
  });

  it("bounds disk usage by serialized bytes, retaining the newest messages", () => {
    const history = new TranscriptHistory(home);
    history.prompt("retired", "oldest");
    for (let i = 0; i < 48; i++) {
      history.observe({
        ...base,
        type: "message.delta",
        partId: String(i),
        text: "\0".repeat(9000),
      });
    }
    history.prompt("retired", "latest");
    expect(statSync(file).size).toBeLessThanOrEqual(2 * 1024 * 1024);
    const restarted = new TranscriptHistory(home);
    expect(restarted.request({ query: "oldest" }).hits).toHaveLength(0);
    expect(restarted.request({ query: "latest" }).hits).toHaveLength(1);
    expect(restarted.request({ query: "\0" }).hits[0]?.text).toHaveLength(8192);
  });

  it("rejects invalid requests", () => {
    const history = new TranscriptHistory(home);
    for (const args of [
      null,
      {},
      { query: " " },
      { query: "a".repeat(257) },
      { query: "x", limit: 17 },
    ]) {
      expect(() => history.request(args)).toThrow("Invalid transcript search");
    }
  });
});
