import { execFile, spawnSync } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { request as httpRequest, Agent, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { SupaplaneClient } from "@echohello/client";
import { afterEach, describe, expect, it } from "vitest";

import { startDaemon, type DaemonHandle } from "../../daemon.js";

const STOP_DEADLINE_MS = 2000;
const CHILD_DEADLINE_MS = 20_000;
const SERVER_PACKAGE_ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const DAEMON_SOURCE = fileURLToPath(new URL("../../daemon.ts", import.meta.url));

function stopWithin(daemon: DaemonHandle, ms: number): Promise<"stopped" | "timed out"> {
  return Promise.race([
    daemon.stop().then(() => "stopped" as const),
    new Promise<"timed out">((resolve) => setTimeout(() => resolve("timed out"), ms)),
  ]);
}

function keepAliveGet(port: number, agent: Agent): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: "127.0.0.1", port, path: "/", agent }, (res) => {
      res.resume();
      res.on("end", () => resolve(res));
    });
    req.on("error", reject);
    req.end();
  });
}

const bunAvailable = spawnSync("bun", ["--version"]).status === 0;

// Bun keeps the HTTP socket behind a terminated WebSocket open, so
// httpServer.close() never settles unless stop() drops those connections.
// Node's close() does not hit this, which is why the check runs in a Bun child.
function runDaemonUnderBun(): Promise<{ stdout: string; exited: boolean }> {
  const script = `
    const { mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { startDaemon } = await import(${JSON.stringify(DAEMON_SOURCE)});
    const { SupaplaneClient } = await import("@echohello/client");
    const home = mkdtempSync(join(tmpdir(), "supaplane-e2e-bun-shutdown-"));
    const daemon = await startDaemon({ config: { listenPort: 0, logLevel: "error" }, supaplaneHome: home });
    const { port } = daemon.httpServer.address();
    const client = new SupaplaneClient({ endpoint: "ws://127.0.0.1:" + port, clientId: "bun-shutdown", clientType: "cli", reconnect: false });
    await client.connect();
    client.close();
    await daemon.stop();
    console.log("stopped");
    process.exit(0);
  `;
  return new Promise((resolve) => {
    const child = execFile(
      "bun",
      ["--eval", script],
      { cwd: SERVER_PACKAGE_ROOT, timeout: CHILD_DEADLINE_MS },
      (error, stdout) => {
        resolve({ stdout, exited: error === null });
      },
    );
    child.stdin?.end();
  });
}

describe("daemon e2e: shutdown", () => {
  let client: SupaplaneClient | undefined;
  let agent: Agent | undefined;

  afterEach(() => {
    client?.close();
    agent?.destroy();
    client = undefined;
    agent = undefined;
  });

  it("stop() resolves while a WebSocket client and an idle keep-alive socket are still open", async () => {
    const supaplaneHome = await mkdtemp(join(tmpdir(), "supaplane-e2e-shutdown-"));
    const daemon = await startDaemon({
      config: { listenPort: 0, logLevel: "error" },
      supaplaneHome,
    });
    const { port } = daemon.httpServer.address() as AddressInfo;

    client = new SupaplaneClient({
      endpoint: `ws://127.0.0.1:${port}`,
      clientId: "e2e-shutdown-client",
      clientType: "cli",
      reconnect: false,
    });
    await client.connect();

    agent = new Agent({ keepAlive: true, maxSockets: 1 });
    await keepAliveGet(port, agent);

    expect(await stopWithin(daemon, STOP_DEADLINE_MS)).toBe("stopped");
  });

  it.skipIf(!bunAvailable)(
    "under Bun, stop() releases a connected WebSocket client so the process exits",
    async () => {
      const result = await runDaemonUnderBun();
      expect(result.exited).toBe(true);
      expect(result.stdout).toContain("stopped");
    },
    CHILD_DEADLINE_MS + 5_000,
  );
});
