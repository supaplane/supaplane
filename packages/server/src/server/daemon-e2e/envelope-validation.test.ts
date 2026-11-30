import { mkdtemp } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SUPAPLANE_PROTOCOL_VERSION } from "@echohello/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";

import { startDaemon, type DaemonHandle } from "../../daemon.js";

interface Frame {
  kind?: string;
  rpc?: string;
  requestId?: string;
  ok?: boolean;
  result?: unknown;
  type?: string;
}

const FRAME_TIMEOUT_MS = 5000;
const POLL_INTERVAL_MS = 25;
const SILENCE_WINDOW_MS = 300;

const HELLO = {
  type: "hello" as const,
  clientId: "e2e-envelope-client",
  clientType: "cli" as const,
  protocolVersion: SUPAPLANE_PROTOCOL_VERSION,
  capabilities: { reconnect: false, binaryFrames: true },
};

describe("daemon e2e: envelope validation", () => {
  let daemon: DaemonHandle;
  let socket: WebSocket;
  let frames: Frame[] = [];

  beforeEach(async () => {
    const supaplaneHome = await mkdtemp(join(tmpdir(), "supaplane-e2e-envelope-"));
    daemon = await startDaemon({
      config: { listenPort: 0, logLevel: "error" },
      supaplaneHome,
    });
    const { port } = daemon.httpServer.address() as AddressInfo;
    frames = [];
    socket = new WebSocket(`ws://127.0.0.1:${port}`);
    socket.on("message", (data) => {
      frames.push(JSON.parse(data.toString()) as Frame);
    });
    await new Promise<void>((resolvePromise, rejectPromise) => {
      socket.once("open", () => resolvePromise());
      socket.once("error", rejectPromise);
    });
    socket.send(JSON.stringify(HELLO));
    await waitForFrame((frame) => frame.type === "hello_ack");
  });

  afterEach(async () => {
    socket.close();
    await daemon.stop();
  });

  function waitForFrame(
    predicate: (frame: Frame) => boolean,
    timeoutMs = FRAME_TIMEOUT_MS,
  ): Promise<Frame> {
    return new Promise<Frame>((resolvePromise, rejectPromise) => {
      const deadline = Date.now() + timeoutMs;
      const poll = (): void => {
        const found = frames.find(predicate);
        if (found) {
          resolvePromise(found);
          return;
        }
        if (Date.now() > deadline) {
          rejectPromise(new Error("waitForFrame timed out"));
          return;
        }
        setTimeout(poll, POLL_INTERVAL_MS);
      };
      poll();
    });
  }

  async function expectSilence(predicate: (frame: Frame) => boolean): Promise<void> {
    await new Promise((resolvePromise) => setTimeout(resolvePromise, SILENCE_WINDOW_MS));
    expect(frames.some(predicate)).toBe(false);
  }

  it("answers a plain rpc request", async () => {
    socket.send(JSON.stringify({ rpc: "provider.list", requestId: "req-plain" }));
    const response = await waitForFrame((frame) => frame.requestId === "req-plain");
    expect(response.kind).toBe("rpc_response");
    expect(response.ok).toBe(true);
  });

  it("ignores a frame carrying an unknown discriminator", async () => {
    socket.send(
      JSON.stringify({
        kind: "totally_bogus",
        rpc: "provider.list",
        requestId: "req-bogus",
      }),
    );
    await expectSilence((frame) => frame.requestId === "req-bogus");
  });

  it("ignores a client-sent rpc_response", async () => {
    socket.send(
      JSON.stringify({
        kind: "rpc_response",
        rpc: "provider.list",
        requestId: "req-echo",
        ok: true,
        result: { providers: ["claude"] },
      }),
    );
    await expectSilence((frame) => frame.requestId === "req-echo");
  });
});
