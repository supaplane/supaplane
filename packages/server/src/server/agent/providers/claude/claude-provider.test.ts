import { describe, expect, it } from "vitest";

import type { Options } from "@anthropic-ai/claude-agent-sdk";
import type { ContextRpcName, CoordinationRpcName, SessionPolicy } from "@echohello/protocol";

import type { CoordinationToolBridge } from "../../agent-sdk-types.js";
import { ClaudeAgentClient } from "./claude-provider.js";

const POLICY: SessionPolicy = {
  executionMode: "coordination_only",
  allowFileEdits: false,
  allowShell: false,
  allowDelegation: true,
};

function captureQuery() {
  const captured: { options?: Options } = {};
  const client = new ClaudeAgentClient({
    query: ((input: { options: Options }) => {
      captured.options = input.options;
      return {
        initializationResult: () => Promise.resolve({}),
        close: () => undefined,
        interrupt: () => Promise.resolve(),
        async *[Symbol.asyncIterator]() {
          /* No messages */
        },
      };
    }) as never,
  });
  return { client, captured };
}

function registeredTools(
  options: Options,
): Record<string, { handler?: (input: unknown) => Promise<unknown> }> {
  const server = options.mcpServers?.supaplane;
  if (server === undefined || !("instance" in server)) return {};
  return (
    server.instance as unknown as {
      _registeredTools: Record<string, { handler?: (input: unknown) => Promise<unknown> }>;
    }
  )._registeredTools;
}

describe("Claude coordination session configuration", () => {
  it("passes sanitized session env and registers role-scoped coordination MCP tools", async () => {
    const savedToken = process.env.SUPAPLANE_AUTH_TOKEN;
    process.env.SUPAPLANE_AUTH_TOKEN = "master-secret";
    try {
      const { client, captured } = captureQuery();
      const invocations: { rpc: CoordinationRpcName | ContextRpcName; args: unknown }[] = [];
      const bridge: CoordinationToolBridge = {
        role: "coordinator",
        allowedRpcs: ["project.list", "worker.spawn"],
        invoke: async (rpc, args) => {
          invocations.push({ rpc, args });
          return { ok: true };
        },
      };
      const env = {
        SUPAPLANE_SESSION_ID: "ses_coord",
        SUPAPLANE_SESSION_ROLE: "coordinator",
        SUPAPLANE_CAPABILITY_TOKEN: "cap_coord",
        SUPAPLANE_MCP_URL: "http://127.0.0.1:17687/api/coordination/mcp",
      };

      const created = await client.createSession(
        {
          cwd: "/tmp/workspace",
          policy: POLICY,
          env,
          coordinationTools: bridge,
        },
        () => undefined,
      );

      expect(captured.options?.env?.SUPAPLANE_CAPABILITY_TOKEN).toBe("cap_coord");
      expect(captured.options?.env?.SUPAPLANE_MCP_URL).toBe(env.SUPAPLANE_MCP_URL);
      expect(captured.options?.env?.SUPAPLANE_SESSION_ROLE).toBe("coordinator");
      expect(captured.options?.env?.SUPAPLANE_AUTH_TOKEN).toBeUndefined();
      expect(captured.options?.env?.SUPAPLANE_DAEMON_AUTH_TOKEN).toBeUndefined();

      expect(captured.options?.permissionMode).toBe("plan");
      expect(captured.options?.settingSources).toEqual([]);
      expect(captured.options?.disallowedTools).toContain("Bash");

      const tools = registeredTools(captured.options!);
      expect(Object.keys(tools)).toContain("project_list");
      expect(Object.keys(tools)).toContain("worker_spawn");
      expect(Object.keys(tools)).not.toContain("worker_report");

      await tools.worker_spawn?.handler?.({ providerId: "claude" });
      expect(invocations).toEqual([{ rpc: "worker.spawn", args: { providerId: "claude" } }]);

      await created.session.dispose();
    } finally {
      if (savedToken === undefined) delete process.env.SUPAPLANE_AUTH_TOKEN;
      else process.env.SUPAPLANE_AUTH_TOKEN = savedToken;
    }
  });
});
