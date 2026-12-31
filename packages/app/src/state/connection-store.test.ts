import { SupaplaneClient } from "@echohello/client";
import { SupaplaneError, type ClientCommand } from "@echohello/protocol";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { reconnectsToSavedHost } from "../saved-host.js";
import { useConnectionStore } from "./connection-store.js";

interface StorageMocks {
  loadSavedConnection: ReturnType<typeof vi.fn>;
  clearConnection: ReturnType<typeof vi.fn>;
  clearTrustedServer: ReturnType<typeof vi.fn>;
  saveConnection: ReturnType<typeof vi.fn>;
  saveTrustedServer: ReturnType<typeof vi.fn>;
}

interface ClientHarness {
  listeners: Map<string, (payload: unknown) => void>;
  commands: ClientCommand[];
  setConnect: (impl: () => Promise<unknown>) => void;
  setRpc: (impl: (method: string) => Promise<unknown>) => void;
}

vi.mock("../storage.js", () => {
  const mocks = {
    clearConnection: vi.fn<() => Promise<void>>(async () => undefined),
    clearTrustedServer: vi.fn<() => Promise<void>>(async () => undefined),
    loadSavedConnection: vi.fn<() => Promise<null>>(async () => null),
    loadTrustedServer: vi.fn<() => Promise<null>>(async () => null),
    saveConnection: vi.fn<() => Promise<void>>(async () => undefined),
    saveTrustedServer: vi.fn<() => Promise<void>>(async () => undefined),
  };
  Reflect.set(globalThis, "__supaplaneStorageMocks", mocks);
  return mocks;
});

// Mock the app factory, not @echohello/client. Bare Bun 1.4.5 keeps a module
// mock for the rest of the process, and the daemon suites import the real client.
vi.mock("./mobile-client.js", () => {
  const clients: FakeClient[] = [];
  const commands: ClientCommand[] = [];
  let connectImpl: () => Promise<unknown> = () => Promise.reject(new Error("unset"));
  let rpcImpl: (method: string) => Promise<unknown>;

  class FakeClient {
    readonly listeners = new Map<string, (payload: unknown) => void>();
    readonly close = vi.fn<() => void>();
    constructor() {
      clients.push(this);
    }
    async connect(): Promise<unknown> {
      const hello = await connectImpl();
      this.listeners.get("open")?.(hello);
      return hello;
    }
    rpc(method: string): Promise<unknown> {
      return rpcImpl(method);
    }
    sendCommand(command: ClientCommand): void {
      commands.push(command);
    }
    on(event: string, listener: (payload: unknown) => void): () => void {
      this.listeners.set(event, listener);
      return () => {
        this.listeners.delete(event);
      };
    }
    onWorkspaceState(): () => void {
      return () => {
        this.listeners.delete("workspace");
      };
    }
    onProjectState(listener: (payload: unknown) => void): () => void {
      return this.on("project", listener);
    }
    onWorkerReport(listener: (payload: unknown) => void): () => void {
      return this.on("report", listener);
    }
    onSessionState(listener: (payload: unknown) => void): () => void {
      return this.on("session", listener);
    }
    onAgentEvent(listener: (payload: unknown) => void): () => void {
      return this.on("agent", listener);
    }
  }

  const harness: ClientHarness = {
    commands,
    get listeners() {
      return clients.at(-1)?.listeners ?? new Map();
    },
    setConnect(impl) {
      connectImpl = impl;
    },
    setRpc(impl) {
      rpcImpl = impl;
    },
  };
  Reflect.set(globalThis, "__supaplaneClientHarness", harness);
  return {
    createMobileClient() {
      return new FakeClient();
    },
  };
});

function storageMocks(): StorageMocks {
  const mocks = Reflect.get(globalThis, "__supaplaneStorageMocks") as StorageMocks | undefined;
  if (!mocks) throw new Error("storage mocks were not installed");
  return mocks;
}

function clientHarness(): ClientHarness {
  const harness = Reflect.get(globalThis, "__supaplaneClientHarness") as ClientHarness | undefined;
  if (!harness) throw new Error("client harness was not installed");
  return harness;
}

const ack = {
  type: "hello_ack" as const,
  serverId: "srv-1",
  serverVersion: "0.0.0",
  daemon: { label: "desk", startedAt: 0, platform: "darwin", arch: "arm64" },
};

const waitingSession = {
  sessionId: "session-1",
  workspaceId: "workspace-1",
  providerId: "cursor",
  status: "waiting",
  startedAt: 0,
  updatedAt: 0,
  pendingPermission: {
    requestId: "permission-1",
    reason: "Edit file",
    payload: {},
    ts: 0,
  },
};

function resetStore(): void {
  useConnectionStore.setState({
    status: "idle",
    error: null,
    serverId: null,
    serverLabel: null,
    serverVersion: null,
    fingerprint: null,
    trusted: false,
    client: null,
    endpoint: null,
    reconnectAttempt: 0,
    workspaces: new Map(),
    sessions: new Map(),
    selectedSessions: new Map(),
    events: new Map(),
    localPrompts: new Map(),
    drafts: new Map(),
    queuedFollowUps: new Map(),
    sending: new Set(),
    fleetPending: new Set(),
    fleetErrors: new Map(),
    saved: null,
    hydrated: true,
  });
}

describe("connection store", () => {
  it("leaves the shared client module available to other suites", () => {
    expect(typeof SupaplaneClient.prototype.rpc).toBe("function");
    expect(typeof SupaplaneClient.prototype.onServerEvent).toBe("function");
    expect(typeof SupaplaneClient.prototype.sendCommand).toBe("function");
  });

  beforeEach(() => {
    resetStore();
    storageMocks().clearConnection.mockClear();
    storageMocks().clearTrustedServer.mockClear();
    storageMocks().saveConnection.mockClear();
    storageMocks().saveTrustedServer.mockClear();
    clientHarness().listeners.clear();
    clientHarness().commands.length = 0;
    clientHarness().setConnect(() => Promise.reject(new Error("unset")));
    clientHarness().setRpc(async (method) =>
      method === "session.list" ? { sessions: [] } : { workspaces: [] },
    );
  });

  const previousHost = { endpoint: "ws://old.local:17687/ws", label: "Old" };

  it("reconnects to the saved host on startup", async () => {
    useConnectionStore.setState({ hydrated: false });
    storageMocks().loadSavedConnection.mockResolvedValueOnce(previousHost);
    clientHarness().setConnect(async () => ack);

    await useConnectionStore.getState().hydrate();

    expect(useConnectionStore.getState()).toMatchObject({
      hydrated: true,
      endpoint: previousHost.endpoint,
      status: "connected",
    });
  });

  it("ignores a startup read after forgetting the host", async () => {
    useConnectionStore.setState({ hydrated: false });
    storageMocks().loadSavedConnection.mockResolvedValueOnce(previousHost);
    const startup = useConnectionStore.getState().hydrate();
    await useConnectionStore.getState().forget();
    await startup;

    expect(useConnectionStore.getState()).toMatchObject({
      hydrated: true,
      saved: null,
      endpoint: null,
      status: "idle",
    });
  });

  it("keeps a manual connection started during a startup read", async () => {
    const nextHost = { endpoint: "ws://new.local:17687/ws", label: "New" };
    storageMocks().loadSavedConnection.mockResolvedValueOnce(previousHost);
    clientHarness().setConnect(async () => ack);
    const startup = useConnectionStore.getState().hydrate();
    await useConnectionStore.getState().connect(nextHost);
    await startup;

    expect(useConnectionStore.getState()).toMatchObject({
      saved: nextHost,
      endpoint: nextHost.endpoint,
      status: "connected",
    });
  });

  it("clears the saved host and returns setup to idle", async () => {
    const close = vi.fn<() => void>();
    useConnectionStore.setState({
      status: "connected",
      saved: { endpoint: "ws://192.168.1.10:17687/ws", label: "Work Mac" },
      client: { close } as never,
      endpoint: "ws://192.168.1.10:17687/ws",
      serverId: "srv-1",
      fingerprint: "fp",
      trusted: true,
    });

    await useConnectionStore.getState().forget();

    const state = useConnectionStore.getState();
    expect(close).toHaveBeenCalledOnce();
    expect(storageMocks().clearConnection).toHaveBeenCalledOnce();
    expect(storageMocks().clearTrustedServer).toHaveBeenCalledOnce();
    expect(state.status).toBe("idle");
    expect(state.saved).toBeNull();
    expect(state.endpoint).toBeNull();
    expect(state.client).toBeNull();
    expect(state.fingerprint).toBeNull();
    expect(state.trusted).toBe(false);
    expect(state.error).toBeNull();
    expect(reconnectsToSavedHost(state.status, state.saved)).toBe(false);
  });

  it("ignores a connect failure that lands after the host is forgotten", async () => {
    let rejectConnect: (err: Error) => void = () => undefined;
    clientHarness().setConnect(
      () =>
        new Promise((_, reject) => {
          rejectConnect = reject;
        }),
    );

    const pending = useConnectionStore.getState().connect({
      endpoint: "ws://10.0.0.8:17687/ws",
      label: "Work Mac",
    });
    await useConnectionStore.getState().forget();
    rejectConnect(new Error("unreachable"));
    clientHarness().listeners.get("error")?.(new Error("socket closed"));
    await pending;

    const state = useConnectionStore.getState();
    expect(state.status).toBe("idle");
    expect(state.error).toBeNull();
    expect(state.saved).toBeNull();
    expect(storageMocks().saveConnection).not.toHaveBeenCalled();
  });

  it("does not restore a host when the handshake finishes after forget", async () => {
    let resolveAck: (value: typeof ack) => void = () => undefined;
    clientHarness().setConnect(
      () =>
        new Promise((resolve) => {
          resolveAck = resolve;
        }),
    );

    const pending = useConnectionStore.getState().connect({
      endpoint: "ws://10.0.0.8:17687/ws",
      label: "Work Mac",
    });
    await useConnectionStore.getState().forget();
    resolveAck(ack);
    await pending;

    expect(useConnectionStore.getState().status).toBe("idle");
    expect(useConnectionStore.getState().saved).toBeNull();
    expect(storageMocks().saveConnection).not.toHaveBeenCalled();
    expect(storageMocks().clearConnection).toHaveBeenCalled();
  });

  it("keeps the typed endpoint when the host is unreachable", async () => {
    clientHarness().setConnect(() =>
      Promise.reject(new Error("WebSocket error connecting to ws://10.0.0.8:17687/ws")),
    );
    await useConnectionStore.getState().connect({
      endpoint: "ws://10.0.0.8:17687/ws",
      label: "Work Mac",
    });

    const state = useConnectionStore.getState();
    expect(state.status).toBe("error");
    expect(state.endpoint).toBe("ws://10.0.0.8:17687/ws");
    expect(state.serverLabel).toBe("Work Mac");
    expect(state.saved).toBeNull();
    expect(state.error).toContain("supaplane daemon start --host 0.0.0.0");
    expect(state.error).toContain("Connect again to retry");
    expect(storageMocks().saveConnection).not.toHaveBeenCalled();
  });

  it("keeps the typed endpoint when the handshake is rejected", async () => {
    clientHarness().setConnect(() =>
      Promise.reject(new SupaplaneError({ code: "unauthorized", message: "pairing required" })),
    );
    await useConnectionStore.getState().connect({ endpoint: "ws://10.0.0.8:17687/ws" });

    const state = useConnectionStore.getState();
    expect(state.status).toBe("error");
    expect(state.endpoint).toBe("ws://10.0.0.8:17687/ws");
    expect(state.saved).toBeNull();
    expect(state.error).toContain("did not complete the Supaplane handshake");
    expect(state.error).toContain("/ws");
    expect(state.error).not.toContain("pairing required");
    expect(storageMocks().saveConnection).not.toHaveBeenCalled();
  });

  it("keeps a live connection when the daemon rejects a command", async () => {
    const harness = clientHarness();
    harness.setConnect(async () => ack);
    await useConnectionStore.getState().connect({ endpoint: "ws://10.0.0.2:17687/ws" });

    const { sessionId } = waitingSession;
    useConnectionStore.setState({
      sending: new Set([sessionId]),
      queuedFollowUps: new Map([[sessionId, { text: "Continue", automatic: true }]]),
    });

    harness.listeners.get("error")?.(
      new SupaplaneError({
        code: "not_found",
        message: "Unknown permission request: permission-1",
      }),
    );

    const state = useConnectionStore.getState();
    expect(state.status).toBe("connected");
    expect(state.error).toBe("Unknown permission request: permission-1");
    expect(state.sending.has(sessionId)).toBe(false);
    expect(state.queuedFollowUps.get(sessionId)).toEqual({ text: "Continue", automatic: false });
  });

  it("fails the connection when an error lands before the handshake", async () => {
    const harness = clientHarness();
    let resolveAck: (value: typeof ack) => void = () => undefined;
    harness.setConnect(
      () =>
        new Promise((resolve) => {
          resolveAck = resolve;
        }),
    );

    const pending = useConnectionStore.getState().connect({ endpoint: "ws://10.0.0.9:17687/ws" });
    harness.listeners.get("error")?.(new Error("socket closed"));

    const state = useConnectionStore.getState();
    expect(state.status).toBe("error");
    expect(state.error).toContain("supaplane daemon start --host 0.0.0.0");

    resolveAck(ack);
    await pending;
  });

  it("saves a host when the handshake finishes first", async () => {
    clientHarness().setConnect(async () => ack);
    await useConnectionStore.getState().connect({ endpoint: "ws://10.0.0.2:17687/ws" });

    expect(storageMocks().saveConnection).toHaveBeenCalledWith({
      endpoint: "ws://10.0.0.2:17687/ws",
      label: "",
    });
    expect(useConnectionStore.getState().status).toBe("connected");
    expect(useConnectionStore.getState().saved).toEqual({
      endpoint: "ws://10.0.0.2:17687/ws",
      label: "",
    });
  });

  it("restores a pending request once when the same client reconnects", async () => {
    const harness = clientHarness();
    harness.setConnect(async () => ack);
    await useConnectionStore.getState().connect({ endpoint: "ws://10.0.0.2:17687/ws" });

    harness.listeners.get("close")?.({ code: 1006, reason: "" });
    harness.listeners.get("reconnecting")?.({ attempt: 1 });
    harness.setRpc(async (method) =>
      method === "session.list" ? { sessions: [waitingSession] } : { workspaces: [] },
    );
    harness.listeners.get("open")?.(ack);
    harness.listeners.get("agent")?.({
      type: "permission_request",
      sessionId: waitingSession.sessionId,
      ...waitingSession.pendingPermission,
    });

    // Let the mocked snapshot RPCs settle after delivering the live event.
    await new Promise((resolve) => setTimeout(resolve, 0));

    const state = useConnectionStore.getState();
    expect(state.status).toBe("connected");
    expect(state.reconnectAttempt).toBe(0);
    expect(state.sessions.get(waitingSession.sessionId)?.pendingPermission).toEqual(
      waitingSession.pendingPermission,
    );
    expect(state.events.get(waitingSession.sessionId)).toHaveLength(1);
  });

  it("sends a queued follow-up after a live turn and pauses it across reconnect", async () => {
    const harness = clientHarness();
    const { sessionId } = waitingSession;
    const ready = { ...waitingSession, status: "idle", pendingPermission: undefined };
    harness.setConnect(async () => ack);
    await useConnectionStore.getState().connect({ endpoint: "ws://10.0.0.2:17687/ws" });

    harness.listeners.get("session")?.(waitingSession);
    expect(useConnectionStore.getState().submitPrompt(sessionId, "Continue")).toBe(true);
    expect(harness.commands).toEqual([]);
    harness.listeners.get("session")?.(ready);
    expect(harness.commands).toEqual([
      { type: "session.send", sessionId, prompt: "Continue", attachments: [] },
    ]);

    harness.listeners.get("session")?.(waitingSession);
    expect(useConnectionStore.getState().submitPrompt(sessionId, "Check the diff")).toBe(true);
    harness.listeners.get("close")?.({ code: 1006, reason: "" });
    harness.listeners.get("reconnecting")?.({ attempt: 1 });
    harness.setRpc(async (method) =>
      method === "session.list" ? { sessions: [ready] } : { workspaces: [] },
    );
    harness.listeners.get("open")?.(ack);
    // Bun 1.4.5 has no vi.waitFor. Let the mocked snapshot RPCs settle.
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(useConnectionStore.getState().sessions.get(sessionId)?.status).toBe("idle");

    expect(harness.commands).toHaveLength(1);
    expect(useConnectionStore.getState().queuedFollowUps.get(sessionId)).toEqual({
      text: "Check the diff",
      automatic: false,
    });
  });

  it("ignores an in-flight reconnect snapshot after forgetting the host", async () => {
    const harness = clientHarness();
    harness.setConnect(async () => ack);
    await useConnectionStore.getState().connect({ endpoint: "ws://10.0.0.2:17687/ws" });

    let finishSnapshot: (value: unknown) => void = () => undefined;
    const snapshot = new Promise((resolve) => {
      finishSnapshot = resolve;
    });
    harness.setRpc(async (method) =>
      method === "session.list" ? await snapshot : { workspaces: [] },
    );
    harness.listeners.get("open")?.(ack);
    await useConnectionStore.getState().forget();
    finishSnapshot({ sessions: [waitingSession] });
    await new Promise((resolve) => setTimeout(resolve, 0));

    const state = useConnectionStore.getState();
    expect(state.status).toBe("idle");
    expect(state.saved).toBeNull();
    expect(state.sessions.size).toBe(0);
    expect(state.events.size).toBe(0);
  });

  it("records fleet RPC failures inline per session and allows retry", async () => {
    const interruptWorker = vi.fn<() => Promise<void>>(async () => {
      throw new Error("interrupt denied");
    });
    const stopWorker = vi.fn<() => Promise<void>>(async () => {
      throw new Error("stop denied");
    });
    const spawnReviewer = vi.fn<() => Promise<void>>(async () => {
      throw new Error("review denied");
    });
    const messageWorker = vi.fn<() => Promise<void>>(async () => {
      throw new Error("steer denied");
    });
    useConnectionStore.setState({
      status: "connected",
      client: { interruptWorker, stopWorker, spawnReviewer, messageWorker } as never,
    });

    await useConnectionStore.getState().interruptWorker("worker-1");
    await useConnectionStore.getState().stopWorker("worker-2");
    await useConnectionStore.getState().requestReview("worker-3", "claude");
    await useConnectionStore.getState().steerWorker("worker-4", "Check the tests");

    expect(Object.fromEntries(useConnectionStore.getState().fleetErrors)).toEqual({
      "worker-1": "Interrupt failed: interrupt denied",
      "worker-2": "Stop failed: stop denied",
      "worker-3": "Review failed: review denied",
      "worker-4": "Steer failed: steer denied",
    });
    expect(useConnectionStore.getState().fleetPending.size).toBe(0);

    interruptWorker.mockResolvedValueOnce(undefined);
    await useConnectionStore.getState().interruptWorker("worker-1");
    expect(useConnectionStore.getState().fleetErrors.has("worker-1")).toBe(false);
    expect(useConnectionStore.getState().fleetErrors.has("worker-2")).toBe(true);
    useConnectionStore.getState().clearFleetError("worker-2");
    expect(useConnectionStore.getState().fleetErrors.has("worker-2")).toBe(false);
  });

  it("drops duplicate fleet actions while the first request is pending", async () => {
    let finishInterrupt: () => void = () => undefined;
    const interruptWorker = vi.fn<() => Promise<void>>(
      () =>
        new Promise<void>((resolve) => {
          finishInterrupt = resolve;
        }),
    );
    useConnectionStore.setState({
      status: "connected",
      client: { interruptWorker } as never,
    });

    const first = useConnectionStore.getState().interruptWorker("worker-1");
    const duplicate = useConnectionStore.getState().interruptWorker("worker-1");

    expect(interruptWorker).toHaveBeenCalledOnce();
    expect(useConnectionStore.getState().fleetPending.has("interrupt:worker-1")).toBe(true);
    finishInterrupt();
    await Promise.all([first, duplicate]);
    expect(useConnectionStore.getState().fleetPending.size).toBe(0);
  });

  it("trims steer prompts and reports empty or offline actions without throwing", async () => {
    const messageWorker = vi.fn<() => Promise<{ delivered: "sent"; resumed: boolean }>>(
      async () => ({
        delivered: "sent",
        resumed: false,
      }),
    );
    useConnectionStore.setState({
      status: "connected",
      client: { messageWorker } as never,
    });

    await useConnectionStore.getState().steerWorker("worker-1", "  Focus on the regression  ");
    expect(messageWorker).toHaveBeenCalledWith({
      sessionId: "worker-1",
      prompt: "Focus on the regression",
      mode: "auto",
      attachments: [],
    });
    await useConnectionStore.getState().steerWorker("worker-1", "   ");
    expect(useConnectionStore.getState().fleetErrors.get("worker-1")).toBe(
      "Enter a message to steer this session.",
    );

    useConnectionStore.setState({ status: "disconnected", client: null });
    await useConnectionStore.getState().stopWorker("worker-2");
    expect(useConnectionStore.getState().fleetErrors.get("worker-2")).toBe(
      "Not connected to the daemon.",
    );
    expect(useConnectionStore.getState().fleetPending.size).toBe(0);
  });
});
