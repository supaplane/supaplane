import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { startDaemon } from "../server/src/daemon.js";
import type { AgentClient } from "../server/src/server/agent/agent-sdk-types.js";

class FixtureError extends Error {}

const FIRST_CHUNK_DELAY_MS = 110;
const SECOND_CHUNK_DELAY_MS = 450;

interface FixtureHandle {
  cwd: string;
  provider: string;
  endpoint: string;
  authToken: string;
  stop: () => Promise<void>;
}

export async function startFixture(): Promise<FixtureHandle> {
  const root = await realpath(await mkdtemp(join(tmpdir(), "supaplane-gpui-")));
  let daemon: Awaited<ReturnType<typeof startDaemon>> | undefined;
  const stop = async (): Promise<void> => {
    try {
      const stopped = daemon?.stop();
      daemon?.httpServer.closeAllConnections();
      await stopped;
    } catch (error) {
      if (
        !(
          error instanceof Error &&
          "code" in error &&
          error.code === "ERR_SERVER_NOT_RUNNING" &&
          !daemon?.httpServer.listening
        )
      ) {
        throw error;
      }
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  };
  try {
    const cwd = join(root, "workspace");
    const home = join(root, "daemon");
    await mkdir(cwd);
    await mkdir(home);
    const authToken = crypto.randomUUID();
    daemon = await startDaemon({
      config: {
        listenHost: "127.0.0.1",
        listenPort: 0,
        logLevel: "fatal",
        logFile: "/dev/null",
        daemonAuthToken: authToken,
        relayEnabled: false,
        pairingQr: false,
      },
      supaplaneHome: home,
    });
    const fake: AgentClient = {
      providerId: "offline-fixture",
      async createSession(args, emit) {
        let turn = 0;
        return {
          handle: {
            provider: "offline-fixture",
            sessionId: crypto.randomUUID(),
            metadata: { cwd: args.cwd },
          },
          session: {
            async send() {
              const partId = `reply-${++turn}`;
              const chunks = [
                "The **local daemon",
                "** received your prompt.\n\nThis reply was streamed, including `inline code`.\n",
              ];
              emit({ type: "status", status: "running", ts: Date.now() });
              for (const [index, text] of chunks.entries()) {
                await delay(index === 0 ? FIRST_CHUNK_DELAY_MS : SECOND_CHUNK_DELAY_MS);
                emit({ type: "message.delta", partId, text, ts: Date.now() });
              }
              emit({ type: "message.final", partId, text: chunks.join(""), ts: Date.now() });
              const context = Array.from(
                { length: 16 },
                (_, index) => `export const step${index} = ${index};`,
              ).join("\n");
              for (const [file, field] of [
                ["src/session.ts", "state"],
                ["src/queue.ts", "queue"],
              ] as const) {
                emit({
                  type: "tool.result",
                  toolCallId: `edit-${turn}-${field}`,
                  durationMs: 1,
                  ts: Date.now(),
                  output: {
                    path: file,
                    before: `export const ${field} = "pending";\n${context}\n`,
                    after: `export const ${field} = "ready";\n${context}\n`,
                  },
                });
              }
              emit({ type: "status", status: "idle", ts: Date.now() });
            },
            async abort() {},
            async dispose() {},
          },
        };
      },
      async resumeSession() {
        throw new FixtureError("The fixture starts fresh sessions");
      },
      async listModels() {
        return [];
      },
      async listModes() {
        return [];
      },
      async listImportableSessions() {
        return [];
      },
    };
    daemon.agentManager.registerProvider(fake);
    const address = daemon.httpServer.address();
    if (!address || typeof address === "string") {
      throw new FixtureError("Fixture daemon did not bind TCP");
    }
    return {
      cwd,
      provider: fake.providerId,
      endpoint: `ws://127.0.0.1:${address.port}`,
      authToken,
      stop,
    };
  } catch (error) {
    await stop();
    throw error;
  }
}
