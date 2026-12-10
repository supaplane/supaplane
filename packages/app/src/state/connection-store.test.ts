import { SupaplaneClient } from "@echohello/client";
import { SupaplaneError } from "@echohello/protocol";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { reconnectsToSavedHost } from "../saved-host.js";
import { useConnectionStore } from "./connection-store.js";

interface StorageMocks {
  clearConnection: ReturnType<typeof vi.fn>;
  clearTrustedServer: ReturnType<typeof vi.fn>;
  saveConnection: ReturnType<typeof vi.fn>;
  saveTrustedServer: ReturnType<typeof vi.fn>;
}

interface ClientHarness {
  listeners: Map<string, (payload: unknown) => void>;
  setConnect: (impl: () => Promise<unknown>) => void;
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
  let connectImpl: () => Promise<unknown> = () => Promise.reject(new Error("unset"));

  class FakeClient {
    readonly listeners = new Map<string, (payload: unknown) => void>();
    readonly close = vi.fn<() => void>();
    connect: () => Promise<unknown>;
    constructor() {
      this.connect = () => connectImpl();
      clients.push(this);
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
    onSessionState(): () => void {
      return () => {
        this.listeners.delete("session");
      };
    }
  }

  const harness: ClientHarness = {
    get listeners() {
      return clients.at(-1)?.listeners ?? new Map();
    },
    setConnect(impl) {
      connectImpl = impl;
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
    saved: null,
    hydrated: true,
  });
}

describe("connection store forget", () => {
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
    clientHarness().setConnect(() => Promise.reject(new Error("unset")));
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
});
