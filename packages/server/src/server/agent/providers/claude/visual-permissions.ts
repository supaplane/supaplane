import { randomUUID } from "node:crypto";
import type { CanUseTool, PermissionResult } from "@anthropic-ai/claude-agent-sdk";
import type {
  AgentEventSink,
  PendingPermissionInfo,
  PermissionDecision,
} from "../../agent-sdk-types.js";

const tools = new Set([
  "mcp__supaplane__media_post",
  "mcp__supaplane__mcp_app_open",
  "mcp__supaplane__html_render",
]);
const denied: PermissionResult = { behavior: "deny", message: "Permission not granted." };

export class VisualPermissions {
  #current: { info: PendingPermissionInfo; finish: (result: PermissionResult) => void } | undefined;
  constructor(private readonly emit: AgentEventSink) {}
  readonly request: CanUseTool = async (name, input, { signal }) => {
    if (!tools.has(name) || signal.aborted || this.#current) return denied;
    const requestId = randomUUID();
    const info = {
      requestId,
      reason: "Allow " + name.slice("mcp__supaplane__".length) + "?",
      payload: { visualTool: name, input },
      ts: Date.now(),
    };
    return new Promise<PermissionResult>((resolve) => {
      const abort = () => this.decide(requestId, "deny");
      this.#current = {
        info,
        finish: (result) => {
          signal.removeEventListener("abort", abort);
          resolve(result);
        },
      };
      signal.addEventListener("abort", abort, { once: true });
      this.emit({ type: "status", status: "waiting", ts: info.ts });
    });
  };
  list() {
    return this.#current ? [this.#current.info] : [];
  }
  decide(id: string, decision: PermissionDecision): "resolved" | "absent" {
    const current = this.#current;
    if (!current || current.info.requestId !== id) return "absent";
    this.#current = undefined;
    current.finish(decision === "allow" ? { behavior: "allow" } : denied);
    this.emit({ type: "status", status: "running", ts: Date.now() });
    return "resolved";
  }
  cancel() {
    if (this.#current) this.decide(this.#current.info.requestId, "deny");
  }
}
