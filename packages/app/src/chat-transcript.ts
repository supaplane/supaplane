import type { AgentEvent, SessionStatus } from "@echohello/protocol";

export interface LocalPrompt {
  afterEvents: number;
  text: string;
}

interface TextPart {
  kind: "reply" | "reasoning";
  key: string;
  text: string;
}

export interface ToolCall {
  kind: "tool";
  key: string;
  name: string;
  input?: unknown;
  progress?: unknown;
  result?: { output: unknown; durationMs: number };
}

export type TranscriptItem =
  | TextPart
  | ToolCall
  | { kind: "prompt" | "error"; key: string; text: string }
  | { kind: "permission"; key: string; text: string; requestId: string };

export interface ToolGroup {
  kind: "tools";
  key: string;
  calls: ToolCall[];
}

export function groupToolCalls(rows: readonly TranscriptItem[]): (TranscriptItem | ToolGroup)[] {
  const grouped: (TranscriptItem | ToolGroup)[] = [];
  let calls: ToolCall[] = [];
  const flush = (): void => {
    const first = calls[0];
    if (!first) return;
    grouped.push(calls.length === 1 ? first : { kind: "tools", key: first.key, calls });
    calls = [];
  };
  for (const row of rows) {
    if (row.kind === "tool" && row.result) {
      calls.push(row);
    } else {
      flush();
      grouped.push(row);
    }
  }
  flush();
  return grouped;
}

export function chatTranscript(
  events: readonly AgentEvent[],
  prompts: readonly LocalPrompt[] = [],
): TranscriptItem[] {
  const rows: TranscriptItem[] = [];
  const parts = new Map<string, TextPart>();
  const tools = new Map<string, ToolCall>();
  let promptIndex = 0;

  const appendPrompts = (eventIndex: number): void => {
    let prompt = prompts[promptIndex];
    while (prompt && prompt.afterEvents <= eventIndex) {
      rows.push({ kind: "prompt", key: `prompt:${promptIndex}`, text: prompt.text });
      promptIndex += 1;
      prompt = prompts[promptIndex];
    }
  };

  events.forEach((event, index) => {
    appendPrompts(index);
    const key = `event:${index}`;
    switch (event.type) {
      case "message.delta":
      case "message.final": {
        const kind = event.type === "message.delta" && event.reasoning ? "reasoning" : "reply";
        const partKey = `${kind}:${event.partId}`;
        const part = parts.get(partKey);
        if (part) {
          part.text = event.type === "message.final" ? event.text : part.text + event.text;
        } else {
          const next: TextPart = { kind, key, text: event.text };
          parts.set(partKey, next);
          rows.push(next);
        }
        break;
      }
      case "tool.start":
      case "tool.progress":
      case "tool.result": {
        let tool = tools.get(event.toolCallId);
        if (!tool) {
          tool = { kind: "tool", key, name: "Tool call" };
          tools.set(event.toolCallId, tool);
          rows.push(tool);
        }
        if (event.type === "tool.start") {
          tool.name = event.name;
          tool.input = event.input;
        } else if (event.type === "tool.progress") {
          tool.progress = event.progress;
        } else {
          tool.result = { output: event.output, durationMs: event.durationMs };
        }
        break;
      }
      case "status":
        if (event.status === "idle" || event.status === "done" || event.status === "error") {
          parts.clear();
        }
        break;
      case "error":
        parts.clear();
        rows.push({ kind: "error", key, text: event.message || event.code });
        break;
      case "permission_request":
        rows.push({ kind: "permission", key, text: event.reason, requestId: event.requestId });
        break;
      default: {
        const unexpected: never = event;
        return unexpected;
      }
    }
  });
  appendPrompts(events.length);
  return rows;
}

export function toolKind(name: string): "terminal" | "file-text" | "edit-3" | "search" | "tool" {
  const action = name.toLowerCase();
  if (/bash|shell|terminal|exec|command/.test(action)) return "terminal";
  if (/search|grep|glob|find/.test(action)) return "search";
  if (/edit|write|patch/.test(action)) return "edit-3";
  if (/read|file/.test(action)) return "file-text";
  return "tool";
}

const previewFields = ["command", "file_path", "filePath", "path", "pattern", "query"] as const;
const MAX_PREVIEW_LENGTH = 160;
const MAX_DETAIL_LENGTH = 16000;

export function toolPreview(input: unknown): string {
  const text = toolInputText(input);
  return text.replace(/\s+/gu, " ").trim().slice(0, MAX_PREVIEW_LENGTH);
}

function toolInputText(input: unknown): string {
  if (typeof input === "string") return input;
  if (!input || typeof input !== "object") return "";
  const fields = input as Record<string, unknown>;
  for (const field of previewFields) {
    const value = fields[field];
    if (typeof value === "string" && value.trim()) return value;
    if (
      field === "command" &&
      Array.isArray(value) &&
      value.every((part) => typeof part === "string")
    ) {
      return value.join(" ");
    }
  }
  return "";
}

export function payloadPreview(value: unknown): { text: string; truncated: boolean } {
  const text = typeof value === "string" ? value : (JSON.stringify(value, null, 2) ?? "");
  return { text: text.slice(0, MAX_DETAIL_LENGTH), truncated: text.length > MAX_DETAIL_LENGTH };
}

export function toolStatus(tool: ToolCall, status: SessionStatus): string {
  if (tool.result) return "Result received";
  if (status === "running") return "Running";
  if (status === "waiting") return "Waiting";
  if (status === "paused") return "Paused";
  return "No result received";
}

export function toolDiff(tool: ToolCall): string | undefined {
  const output = tool.result?.output;
  const isPatch = (text: string): boolean =>
    /^(?:diff --git |--- [^\n]+\n\+\+\+ )/m.test(text) && /^@@ /m.test(text);
  if (typeof output === "string") return isPatch(output) ? output : undefined;
  if (output && typeof output === "object" && "diff" in output && typeof output.diff === "string") {
    return isPatch(output.diff) ? output.diff : undefined;
  }
  if (Array.isArray(output)) {
    for (const block of output) {
      if (
        block &&
        typeof block === "object" &&
        "text" in block &&
        typeof block.text === "string" &&
        isPatch(block.text)
      ) {
        return block.text;
      }
    }
  }
  return undefined;
}
