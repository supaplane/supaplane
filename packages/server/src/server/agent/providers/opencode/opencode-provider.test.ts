import { describe, expect, it } from "vitest";

import type { Config, OpencodeClient } from "@opencode-ai/sdk";
import type { SessionPolicy } from "@echohello/protocol";

import type { CoordinationToolBridge } from "../../agent-sdk-types.js";
import { OpenCodeAgentClient } from "./opencode-provider.js";

const POLICY: SessionPolicy = {
  executionMode: "coordination_only",
  allowFileEdits: false,
  allowShell: false,
  allowDelegation: true,
};

describe("OpenCode coordination session configuration", () => {
  it("spawns an isolated server with sanitized env, coordination MCP, and plan restrictions", async () => {
    const savedAuthToken = process.env.SUPAPLANE_AUTH_TOKEN;
    const savedDaemonToken = process.env.SUPAPLANE_DAEMON_AUTH_TOKEN;
    process.env.SUPAPLANE_AUTH_TOKEN = "master-secret";
    process.env.SUPAPLANE_DAEMON_AUTH_TOKEN = "daemon-master-secret";
    const launches: { config?: Config; env: Record<string, string | undefined> }[] = [];

    try {
      const createOpencode = (options?: { config?: Config }) => {
        launches.push({
          ...(options?.config !== undefined ? { config: options.config } : {}),
          env: { ...process.env },
        });
        const client = {
          session: {
            create: async () => ({ data: { id: "oc-coordinator" } }),
          },
          event: {
            subscribe: async () => ({
              stream: (async function* emptyEvents() {
                /* No events */
              })(),
            }),
          },
        } as unknown as OpencodeClient;
        return Promise.resolve({
          client,
          server: { url: "http://127.0.0.1:1", close: () => undefined },
        });
      };
      const client = new OpenCodeAgentClient({ createOpencode: createOpencode as never });
      const bridge: CoordinationToolBridge = {
        role: "coordinator",
        allowedRpcs: ["project.list", "worker.spawn"],
        invoke: async () => ({ ok: true }),
      };
      const env = {
        SUPAPLANE_SESSION_ID: "ses_coord",
        SUPAPLANE_SESSION_ROLE: "coordinator",
        SUPAPLANE_CAPABILITY_TOKEN: "cap_coord",
        SUPAPLANE_MCP_URL: "http://127.0.0.1:17687/api/coordination/mcp",
        SUPAPLANE_AUTH_TOKEN: "must-not-leak",
      };

      const created = await client.createSession(
        { cwd: "/tmp/workspace", policy: POLICY, env, coordinationTools: bridge },
        () => undefined,
      );

      expect(launches).toHaveLength(1);
      expect(launches[0]?.env).toMatchObject({
        SUPAPLANE_SESSION_ID: "ses_coord",
        SUPAPLANE_SESSION_ROLE: "coordinator",
        SUPAPLANE_CAPABILITY_TOKEN: "cap_coord",
        SUPAPLANE_MCP_URL: env.SUPAPLANE_MCP_URL,
      });
      expect(launches[0]?.env.SUPAPLANE_AUTH_TOKEN).toBeUndefined();
      expect(launches[0]?.env.SUPAPLANE_DAEMON_AUTH_TOKEN).toBeUndefined();
      expect(process.env.SUPAPLANE_AUTH_TOKEN).toBe("master-secret");

      expect(launches[0]?.config?.mcp).toEqual({
        supaplane_coordination: {
          type: "remote",
          url: env.SUPAPLANE_MCP_URL,
          headers: { authorization: "Bearer cap_coord" },
          oauth: false,
        },
      });
      expect(launches[0]?.config?.agent?.plan).toMatchObject({
        permission: { edit: "deny", bash: "deny", external_directory: "deny" },
        tools: { edit: false, write: false, patch: false, bash: false },
      });
      expect(created.handle.metadata?.modeId).toBe("plan");

      await created.session.dispose();
      await client.dispose();
    } finally {
      if (savedAuthToken === undefined) delete process.env.SUPAPLANE_AUTH_TOKEN;
      else process.env.SUPAPLANE_AUTH_TOKEN = savedAuthToken;
      if (savedDaemonToken === undefined) delete process.env.SUPAPLANE_DAEMON_AUTH_TOKEN;
      else process.env.SUPAPLANE_DAEMON_AUTH_TOKEN = savedDaemonToken;
    }
  });

  it("single-flights concurrent starts and closes a keyed server after its last session", async () => {
    let release: () => void = () => {
      throw new Error("OpenCode test release was not initialized");
    };
    const blocked = new Promise<void>((resolvePromise) => {
      release = () => resolvePromise();
    });
    let launchCount = 0;
    let closeCount = 0;
    let nextSession = 0;
    const createOpencode = async () => {
      launchCount += 1;
      await blocked;
      const client = {
        session: {
          create: async () => {
            nextSession += 1;
            return { data: { id: `oc-${nextSession}` } };
          },
        },
        event: {
          subscribe: async () => ({
            stream: (async function* emptyEvents() {
              /* No events */
            })(),
          }),
        },
      } as unknown as OpencodeClient;
      return {
        client,
        server: {
          url: "http://127.0.0.1:1",
          close: () => {
            closeCount += 1;
          },
        },
      };
    };
    const client = new OpenCodeAgentClient({ createOpencode: createOpencode as never });
    const args = {
      cwd: "/tmp/workspace",
      env: {
        SUPAPLANE_SESSION_ID: "ses_coord",
        SUPAPLANE_CAPABILITY_TOKEN: "cap_coord",
        SUPAPLANE_MCP_URL: "http://127.0.0.1:17687/api/coordination/mcp",
      },
      policy: POLICY,
    };

    const firstPending = client.createSession(args, () => undefined);
    const secondPending = client.createSession(args, () => undefined);
    expect(launchCount).toBe(1);
    release();
    const [first, second] = await Promise.all([firstPending, secondPending]);

    await first.session.dispose();
    expect(closeCount).toBe(0);
    await second.session.dispose();
    expect(closeCount).toBe(1);
    await client.dispose();
    expect(closeCount).toBe(1);
  });
});
