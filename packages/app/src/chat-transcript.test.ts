import { describe, expect, it } from "vitest";

import {
  chatTranscript,
  groupToolCalls,
  payloadPreview,
  toolDiff,
  toolPreview,
  toolStatus,
  type ToolCall,
} from "./chat-transcript.js";

const event = { sessionId: "chat", ts: 1 };

describe("chatTranscript", () => {
  it("joins reply chunks, replaces them with the final text, and keeps reasoning separate", () => {
    const rows = chatTranscript([
      { ...event, type: "message.delta", partId: "one", text: "Think", reasoning: true },
      { ...event, type: "message.delta", partId: "one", text: "Fix" },
      { ...event, type: "message.delta", partId: "one", text: "ed" },
      { ...event, type: "message.final", partId: "one", text: "Fixed the tests." },
    ]);

    expect(rows).toEqual([
      { kind: "reasoning", key: "event:0", text: "Think" },
      { kind: "reply", key: "event:1", text: "Fixed the tests." },
    ]);
  });

  it("anchors local prompts by event order and handles reused part IDs on later turns", () => {
    const rows = chatTranscript(
      [
        { ...event, type: "message.delta", partId: "msg", text: "First answer" },
        { ...event, type: "status", status: "idle" },
        { ...event, type: "message.delta", partId: "msg", text: "Second answer" },
      ],
      [
        { afterEvents: 0, text: "First prompt" },
        { afterEvents: 2, text: "Second prompt" },
      ],
    );

    expect(rows.map((row) => (row.kind === "tool" ? "" : row.text))).toEqual([
      "First prompt",
      "First answer",
      "Second prompt",
      "Second answer",
    ]);
  });

  it("keeps a single tool row with input, progress and result, including late tool metadata", () => {
    const call = { ...event, toolCallId: "call" };
    const rows = chatTranscript([
      { ...call, type: "tool.progress", progress: "Reading" },
      { ...call, type: "tool.result", output: { files: 2 }, durationMs: 42 },
      { ...call, type: "tool.start", name: "Read", input: { file_path: "src/index.ts" } },
    ]);

    expect(rows).toEqual([
      {
        kind: "tool",
        key: "event:0",
        name: "Read",
        input: { file_path: "src/index.ts" },
        progress: "Reading",
        result: { output: { files: 2 }, durationMs: 42 },
      },
    ]);
  });

  it("preserves permission requests and errors while folding away status chatter", () => {
    expect(
      chatTranscript([
        { ...event, type: "status", status: "running" },
        {
          ...event,
          type: "permission_request",
          requestId: "approval",
          reason: "Write settings",
          payload: null,
        },
        { ...event, type: "error", code: "provider_error", message: "Session closed" },
      ]),
    ).toEqual([
      { kind: "permission", key: "event:1", requestId: "approval", text: "Write settings" },
      { kind: "error", key: "event:2", text: "Session closed" },
    ]);
  });
});

describe("tool details", () => {
  it("groups adjacent results without hiding a running call or spanning an approval", () => {
    const finished: ToolCall = {
      kind: "tool",
      key: "finished",
      name: "Read",
      result: { output: "file", durationMs: 1 },
    };
    const next = { ...finished, key: "next" };
    const running: ToolCall = { kind: "tool", key: "running", name: "Shell" };
    const approval = {
      kind: "permission",
      key: "approval",
      text: "Write settings",
      requestId: "approval",
    } as const;
    expect(groupToolCalls([finished, next, approval, running])).toEqual([
      { kind: "tools", key: finished.key, calls: [finished, next] },
      approval,
      running,
    ]);
  });

  it("only recognises a returned unified diff and accepts provider text blocks", () => {
    const diff = "--- a/index.ts\n+++ b/index.ts\n@@ -1 +1 @@\n- before\n+ after";
    const tool = { kind: "tool", key: "tool", name: "Shell" } as const;
    expect(toolDiff({ ...tool, input: { command: "git diff" } })).toBeUndefined();
    expect(toolDiff({ ...tool, result: { output: "No changes", durationMs: 1 } })).toBeUndefined();
    expect(toolDiff({ ...tool, result: { output: { diff }, durationMs: 1 } })).toBe(diff);
    expect(
      toolDiff({ ...tool, result: { output: [{ type: "text", text: diff }], durationMs: 1 } }),
    ).toBe(diff);
  });

  it("shows a compact command and does not infer a successful exit from a result", () => {
    expect(toolPreview({ command: ["git", "status", "--short"] })).toBe("git status --short");
    const tool = { kind: "tool", key: "tool", name: "Shell" } as const;
    expect(toolStatus(tool, "idle")).toBe("No result received");
    expect(toolStatus({ ...tool, result: { durationMs: 5, output: "Failed" } }, "error")).toBe(
      "Result received",
    );
    expect(payloadPreview("x".repeat(16001))).toEqual({ text: "x".repeat(16000), truncated: true });
  });
});
