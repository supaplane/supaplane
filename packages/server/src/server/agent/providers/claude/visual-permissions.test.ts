import type { AgentEventSink } from "../../agent-sdk-types.js";
import { describe, it, expect, vi } from "vitest";
import { VisualPermissions } from "./visual-permissions.js";
import { ClaudeAgentClient } from "./claude-provider.js";
import type { Options } from "@anthropic-ai/claude-agent-sdk";

const sdk = vi.hoisted(() => ({ query: vi.fn<(args: { options: Options }) => unknown>() }));
vi.mock("@anthropic-ai/claude-agent-sdk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@anthropic-ai/claude-agent-sdk")>()),
  query: sdk.query,
}));

describe("Claude visual sessions", () => {
  it("accepts prompts after SDK startup without waiting for a transcript and reuses the session on resume", async () => {
    const initialized = vi.fn<() => Promise<object>>(async () => ({}));
    sdk.query.mockImplementation(() => ({
      initializationResult: initialized,
      close: vi.fn<() => void>(),
      [Symbol.asyncIterator]() {
        return { next: async () => ({ done: true }) };
      },
    }));
    const client = new ClaudeAgentClient();
    const first = await client.createSession(
      { cwd: "/tmp", modelId: "sonnet" },
      vi.fn<AgentEventSink>(),
    );
    expect(initialized).toHaveBeenCalledOnce();
    expect(first.handle.sessionId).toMatch(/^[\da-f-]{36}$/);
    expect(sdk.query.mock.calls[0]?.[0].options.sessionId).toBe(first.handle.sessionId);
    await first.session.dispose();
    const resumed = await client.resumeSession(
      { cwd: "/tmp", handle: first.handle },
      vi.fn<AgentEventSink>(),
    );
    expect(sdk.query.mock.calls[1]?.[0].options).toMatchObject({
      resume: first.handle.sessionId,
      model: "sonnet",
    });
    expect(sdk.query.mock.calls[1]?.[0].options.sessionId).toBeUndefined();
    expect(resumed.handle.sessionId).toBe(first.handle.sessionId);
    await resumed.session.dispose();
  });
  it.each(["media_post", "mcp_app_open", "html_render"])(
    "grants %s only once to the matching request",
    async (tool) => {
      const emit = vi.fn<AgentEventSink>();
      const gate = new VisualPermissions(emit);
      const signal = new AbortController().signal;
      const pending = gate.request(
        "mcp__supaplane__" + tool,
        { example: true },
        { signal, toolUseID: "test", requestId: "sdk-test" },
      );
      const id = gate.list()[0]?.requestId ?? "";
      expect(id).not.toBe("");
      expect(gate.decide("stale", "allow")).toBe("absent");
      expect(gate.decide(id, "allow")).toBe("resolved");
      expect(await pending).toEqual({ behavior: "allow" });
      expect(gate.decide(id, "allow")).toBe("absent");
      expect(gate.list()).toEqual([]);
      expect(
        emit.mock.calls.map(([event]) => (event.type === "status" ? event.status : null)),
      ).toEqual(["waiting", "running"]);
    },
  );
  it("denies other tools, cancelled prompts and declined requests", async () => {
    const gate = new VisualPermissions(vi.fn<AgentEventSink>());
    const controller = new AbortController();
    const options = { signal: controller.signal, toolUseID: "test", requestId: "sdk-test" };
    expect((await gate.request("Bash", {}, options))?.behavior).toBe("deny");
    const one = gate.request("mcp__supaplane__media_post", {}, options);
    gate.decide(gate.list()[0]?.requestId ?? "", "deny");
    expect((await one)?.behavior).toBe("deny");
    const two = gate.request("mcp__supaplane__mcp_app_open", {}, options);
    controller.abort();
    expect((await two)?.behavior).toBe("deny");
    expect(gate.list()).toEqual([]);
  });
});
