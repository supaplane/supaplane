import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  type ServerEvent,
  ServerEnvelopeSchema,
  SUPAPLANE_PROTOCOL_VERSION,
} from "@echohello/protocol";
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
  event?: ServerEvent;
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

const PROJECT_EVENT: ServerEvent = {
  kind: "project_state",
  project: {
    projectId: "prj_alpha",
    name: "Alpha",
    rootCwd: "/tmp/alpha",
    contextRevision: 0,
    updatedAt: 1,
  },
};
const WORKER_REPORT_EVENT: ServerEvent = {
  kind: "worker_report",
  report: {
    reportId: "rpt_alpha",
    sessionId: "ses_alpha",
    projectId: "prj_alpha",
    kind: "checkpoint",
    summary: "ready",
    commits: [],
    changedFiles: [],
    findings: [],
    verification: [],
    createdAt: 1,
  },
};
const AGENT_EVENT: ServerEvent = {
  kind: "event",
  event: { type: "status", sessionId: "ses_alpha", status: "idle", ts: 1 },
};
const SESSION_EVENT: ServerEvent = {
  kind: "session_state",
  session: {
    sessionId: "ses_alpha",
    workspaceId: "ws_alpha",
    projectId: "prj_alpha",
    providerId: "mock",
    status: "idle",
    startedAt: 1,
    updatedAt: 1,
    forkCount: 0,
  },
};

function workspaceEvent(projectId: string): ServerEvent {
  const suffix = projectId === "prj_alpha" ? "alpha" : "beta";
  return {
    kind: "workspace_state",
    workspace: {
      workspaceId: `ws_${suffix}`,
      cwd: `/tmp/${suffix}`,
      projectId,
      dirty: false,
      freshness: "stale",
      updatedAt: 1,
    },
  };
}

const ALL_EVENT_KINDS = [
  AGENT_EVENT,
  SESSION_EVENT,
  workspaceEvent("prj_alpha"),
  PROJECT_EVENT,
  WORKER_REPORT_EVENT,
] as const;

async function waitUntil(predicate: () => boolean, description: string): Promise<void> {
  const deadline = Date.now() + FRAME_TIMEOUT_MS;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${description}`);
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
}

async function waitForTopics(
  daemon: DaemonHandle,
  clientId: string,
  topics: readonly string[],
): Promise<void> {
  await waitUntil(() => {
    const session = [...daemon.wsServer.sessions.values()].find(
      (candidate) => candidate.clientId === clientId,
    );
    if (!session) return false;
    return (
      JSON.stringify([...session.subscribedTopics].sort()) === JSON.stringify([...topics].sort())
    );
  }, `${clientId} subscriptions`);
}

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

  it("keeps legacy firehose delivery while withholding coordination-only events", async () => {
    const port = (daemon.httpServer.address() as AddressInfo).port;
    const capable = new SupaplaneClient({
      endpoint: `ws://127.0.0.1:${port}`,
      clientId: "coordination-capable",
      clientType: "web",
      reconnect: false,
    });
    const capableEvents: ServerEvent[] = [];
    capable.onServerEvent((event) => capableEvents.push(event));
    try {
      await capable.connect();
      await waitForTopics(daemon, "coordination-capable", ["*"]);

      daemon.wsServer.broadcast(workspaceEvent("prj_alpha"), ["project:prj_alpha"]);
      daemon.wsServer.broadcast(PROJECT_EVENT, ["project:prj_alpha"]);
      daemon.wsServer.broadcast(WORKER_REPORT_EVENT, ["project:prj_alpha"]);

      await waitForFrame((frame) => frame.event?.kind === "workspace_state");
      await waitUntil(() => capableEvents.length === 3, "capability-gated events");
      expect(frames.filter((frame) => frame.event).map((frame) => frame.event?.kind)).toEqual([
        "workspace_state",
      ]);
      expect(capableEvents.map((event) => event.kind)).toEqual([
        "workspace_state",
        "project_state",
        "worker_report",
      ]);
    } finally {
      capable.close();
    }
  });

  it("delivers every event kind by default immediately after connect and reconnect", async () => {
    const port = (daemon.httpServer.address() as AddressInfo).port;
    const client = new SupaplaneClient({
      endpoint: `ws://127.0.0.1:${port}`,
      clientId: "default-events",
      clientType: "desktop",
      reconnectBackoffMs: 10,
    });
    const events: ServerEvent[] = [];
    let hellos = 0;
    const reconnected = new Promise<void>((resolve) => {
      client.on("open", () => {
        hellos += 1;
        if (hellos === 2) resolve();
      });
    });
    client.onServerEvent((event) => events.push(event));
    try {
      await client.connect();
      await waitForTopics(daemon, "default-events", ["*"]);
      for (const event of ALL_EVENT_KINDS) {
        daemon.wsServer.broadcast(event, ["project:prj_alpha"]);
      }
      await waitUntil(() => events.length === ALL_EVENT_KINDS.length, "initial default events");

      const serverSocket = [...daemon.wsServer.sessions].find(
        ([, session]) => session.clientId === "default-events",
      )?.[0];
      expect(serverSocket).toBeDefined();
      serverSocket!.terminate();
      await reconnected;
      await waitForTopics(daemon, "default-events", ["*"]);
      for (const event of ALL_EVENT_KINDS) {
        daemon.wsServer.broadcast(event, ["project:prj_alpha"]);
      }
      await waitUntil(
        () => events.length === ALL_EVENT_KINDS.length * 2,
        "replayed default events",
      );
      expect(events.map((event) => event.kind)).toEqual([
        ...ALL_EVENT_KINDS.map((event) => event.kind),
        ...ALL_EVENT_KINDS.map((event) => event.kind),
      ]);
    } finally {
      client.close();
    }
  });

  it("replays narrowed subscriptions without leaking events across projects", async () => {
    const port = (daemon.httpServer.address() as AddressInfo).port;
    const alpha = new SupaplaneClient({
      endpoint: `ws://127.0.0.1:${port}`,
      clientId: "project-alpha",
      clientType: "web",
      reconnectBackoffMs: 10,
    });
    const beta = new SupaplaneClient({
      endpoint: `ws://127.0.0.1:${port}`,
      clientId: "project-beta",
      clientType: "web",
      reconnect: false,
    });
    const alphaEvents: ServerEvent[] = [];
    const betaEvents: ServerEvent[] = [];
    alpha.onServerEvent((event) => alphaEvents.push(event));
    beta.onServerEvent((event) => betaEvents.push(event));
    try {
      await Promise.all([alpha.connect(), beta.connect()]);
      alpha.sendCommand({ type: "subscribe", topics: ["project:prj_alpha"] });
      beta.sendCommand({ type: "subscribe", topics: ["project:prj_beta"] });
      await waitForTopics(daemon, "project-alpha", ["project:prj_alpha"]);
      await waitForTopics(daemon, "project-beta", ["project:prj_beta"]);

      const betaProject: ServerEvent = {
        kind: "project_state",
        project: {
          projectId: "prj_beta",
          name: "Beta",
          rootCwd: "/tmp/beta",
          contextRevision: 0,
          updatedAt: 1,
        },
      };
      daemon.wsServer.broadcast(PROJECT_EVENT, ["project:prj_alpha"]);
      daemon.wsServer.broadcast(betaProject, ["project:prj_beta"]);
      await waitUntil(
        () => alphaEvents.length === 1 && betaEvents.length === 1,
        "cross-project scoped events",
      );
      expect(alphaEvents).toMatchObject([PROJECT_EVENT]);
      expect(betaEvents).toMatchObject([betaProject]);

      const reconnected = new Promise<void>((resolve) => alpha.on("open", () => resolve()));
      const serverSocket = [...daemon.wsServer.sessions].find(
        ([, session]) => session.clientId === "project-alpha",
      )?.[0];
      serverSocket!.terminate();
      await reconnected;
      await waitForTopics(daemon, "project-alpha", ["project:prj_alpha"]);
      daemon.wsServer.broadcast(betaProject, ["project:prj_beta"]);
      daemon.wsServer.broadcast(PROJECT_EVENT, ["project:prj_alpha"]);
      await waitUntil(() => alphaEvents.length === 2, "reconnected scoped event");
      expect(alphaEvents).toMatchObject([PROJECT_EVENT, PROJECT_EVENT]);
    } finally {
      alpha.close();
      beta.close();
    }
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
