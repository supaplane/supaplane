import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ServerEnvelopeSchema, SUPAPLANE_PROTOCOL_VERSION } from "@echohello/protocol";
import { SupaplaneClient } from "@echohello/client";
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

  it("requires an authenticated daemon to read or change schedules", async () => {
    for (const action of ["list", "create"]) {
      socket.send(JSON.stringify({ rpc: "task.schedule", args: { action }, requestId: action }));
      expect(await waitForFrame((frame) => frame.requestId === action)).toMatchObject({
        ok: false,
        error: { code: "unauthorized" },
      });
    }
  });

  it("rejects a mismatched browser origin before the handshake", async () => {
    const { port } = daemon.httpServer.address() as AddressInfo;
    const other = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
      origin: "https://unrelated.invalid",
    });
    const opened = await new Promise<boolean>((resolve) => {
      other.once("open", () => resolve(true));
      other.once("error", () => resolve(false));
    });
    other.terminate();
    expect(opened).toBe(false);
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

it("allows an authenticated desktop client to list schedules", async () => {
  const supaplaneHome = await mkdtemp(join(tmpdir(), "supaplane-e2e-authenticated-tasks-"));
  const daemon = await startDaemon({
    config: {
      listenHost: "127.0.0.1",
      listenPort: 0,
      logLevel: "error",
      daemonAuthToken: "desktop-test-token",
    },
    supaplaneHome,
  });
  const { port } = daemon.httpServer.address() as AddressInfo;
  const client = new SupaplaneClient({
    endpoint: `ws://127.0.0.1:${port}/ws`,
    clientId: "desktop-test",
    clientType: "desktop",
    authToken: "desktop-test-token",
    reconnect: false,
  });
  try {
    await client.connect();
    expect(await client.rpc("task.schedule", { action: "list" })).toEqual([]);
  } finally {
    client.close();
    await daemon.stop();
    await rm(supaplaneHome, { recursive: true, force: true });
  }
});

it("sends and surfaces an unauthorised handshake error, then shuts down", async () => {
  const supaplaneHome = await mkdtemp(join(tmpdir(), "supaplane-e2e-rejected-hello-"));
  const daemon = await startDaemon({
    config: {
      listenHost: "127.0.0.1",
      listenPort: 0,
      logLevel: "error",
      daemonAuthToken: "envelope-test-token",
    },
    supaplaneHome,
  });
  let socket: WebSocket | undefined;
  try {
    const { port } = daemon.httpServer.address() as AddressInfo;
    const client = new WebSocket(`ws://127.0.0.1:${port}`);
    socket = client;
    const frames: string[] = [];
    const close = await new Promise<{ code: number; reason: string }>((resolve, reject) => {
      client.on("message", (data) => frames.push(data.toString()));
      client.once("error", reject);
      client.once("close", (code, reason) => resolve({ code, reason: reason.toString() }));
      client.once("open", () => {
        client.send(JSON.stringify({ ...HELLO, authToken: "invalid-test-token" }));
      });
    });

    expect(frames.map((frame) => ServerEnvelopeSchema.parse(JSON.parse(frame)))).toEqual([
      { type: "error", code: "unauthorized", message: "Unauthorized" },
    ]);
    expect(close).toEqual({ code: 1008, reason: "Unauthorized" });

    const supaplaneClient = new SupaplaneClient({
      endpoint: `ws://127.0.0.1:${port}`,
      clientId: HELLO.clientId,
      clientType: HELLO.clientType,
      authToken: "invalid-test-token",
      reconnect: true,
      maxReconnectAttempts: 1,
    });
    try {
      await expect(supaplaneClient.connect()).rejects.toMatchObject({
        code: "unauthorized",
        message: "Unauthorized",
      });
      expect(supaplaneClient.helloAck).toBeNull();
    } finally {
      supaplaneClient.close();
    }
    expect(daemon.wsServer.sessions.size).toBe(0);
  } finally {
    socket?.terminate();
    await daemon.stop();
    await rm(supaplaneHome, { recursive: true, force: true });
  }
});
