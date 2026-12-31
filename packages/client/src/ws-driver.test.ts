import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import {
  ClientCapabilitiesSchema,
  type Envelope,
  type HelloAckMessage,
  RpcRequestSchema,
  type RpcRequest,
  type ServerEvent,
  SupaplaneError,
} from "@echohello/protocol";

import { WsDriver } from "./ws-driver.js";
import { SupaplaneClient } from "./supaplane-client.js";
import type { SupaplaneClientListener } from "./types.js";

class TestWebSocket extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 3;
  static instances: TestWebSocket[] = [];
  readyState = TestWebSocket.CONNECTING;
  readonly sent: string[] = [];

  constructor(_url: string | URL) {
    super();
    TestWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  open(): void {
    this.readyState = TestWebSocket.OPEN;
    this.dispatchEvent(new Event("open"));
  }

  close(code = 1000, reason = ""): void {
    if (this.readyState === TestWebSocket.CLOSED) return;
    this.readyState = TestWebSocket.CLOSED;
    this.dispatchEvent(Object.assign(new Event("close"), { code, reason }));
  }

  receive(data: unknown): void {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }
}

const helloAck: HelloAckMessage = {
  type: "hello_ack",
  serverId: "srv_test",
  serverVersion: "0.0.0",
  protocolVersion: 1,
  capabilities: {
    providers: ["claude"],
    relay: false,
    worktrees: false,
    coordination: false,
    scheduling: false,
    voice: false,
    settingsSync: false,
    projectContext: false,
  },
  daemon: { startedAt: 0, platform: "darwin", arch: "arm64" },
};

describe("WsDriver incoming envelopes", () => {
  const originalWebSocket = globalThis.WebSocket;
  let driver: WsDriver;
  let socket: TestWebSocket;
  let onEnvelope: Mock<(envelope: Envelope) => void>;
  let onError: Mock<(error: Error) => void>;
  let onOpen: Mock<(ack: HelloAckMessage) => void>;
  let onServerEvent: Mock<(event: ServerEvent) => void>;

  beforeEach(() => {
    globalThis.WebSocket = TestWebSocket as unknown as typeof WebSocket;
    TestWebSocket.instances = [];
    onEnvelope = vi.fn<(envelope: Envelope) => void>();
    onError = vi.fn<(error: Error) => void>();
    onOpen = vi.fn<(ack: HelloAckMessage) => void>();
    onServerEvent = vi.fn<(event: ServerEvent) => void>();
    driver = new WsDriver({
      endpoint: "ws://127.0.0.1:17687/ws",
      clientId: "test-client",
      clientType: "web",
      capabilities: ClientCapabilitiesSchema.parse({}),
      reconnect: false,
      onEnvelope,
    });
    driver.on("error", onError);
    driver.on("open", onOpen);
    driver.onServerEvent(onServerEvent);
    driver.connect();
    socket = TestWebSocket.instances[0]!;
  });

  afterEach(() => {
    driver.close();
    globalThis.WebSocket = originalWebSocket;
  });

  it.each([
    ["malformed JSON", "{"],
    ["null", "null"],
    ["a number", "42"],
    ["a string", '"hello"'],
    ["an array", "[]"],
    ["an empty object", "{}"],
    ["an incomplete hello_ack", '{"type":"hello_ack"}'],
    ["an error without a message", '{"type":"error","code":"unauthorized"}'],
    ["an unsupported protocol version", JSON.stringify({ ...helloAck, protocolVersion: 2 })],
    ["an invalid server event", '{"event":{"kind":"ping","ts":"invalid"}}'],
    ["an incomplete RPC response", '{"kind":"rpc_response","rpc":"test","requestId":"1"}'],
    ["a client command", '{"cmd":{"type":"ping","ts":1}}'],
  ])("rejects %s and accepts a subsequent valid frame", (_name, data) => {
    socket.receive(data);

    expect(onError).toHaveBeenCalledOnce();
    expect(onError.mock.calls[0]?.[0]).toBeInstanceOf(Error);
    expect(onError.mock.calls[0]?.[0]).toMatchObject({
      code: "bad_request",
      message: "Invalid server envelope",
    });
    expect(onEnvelope).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
    expect(onServerEvent).not.toHaveBeenCalled();
    expect(driver.helloAck).toBeNull();

    socket.receive(JSON.stringify(helloAck));

    expect(onEnvelope.mock.calls).toEqual([[helloAck]]);
    expect(onOpen.mock.calls).toEqual([[helloAck]]);
    expect(driver.helloAck).toEqual(helloAck);
  });

  it("routes valid server events", () => {
    const event = { kind: "ping", ts: 123 };

    socket.receive(JSON.stringify({ event }));

    expect(onServerEvent.mock.calls).toEqual([[event]]);
    expect(onEnvelope.mock.calls).toEqual([[{ event }]]);
    expect(onError).not.toHaveBeenCalled();
  });

  it("emits the daemon's handshake rejection code and message", () => {
    socket.open();
    socket.receive(
      JSON.stringify({ type: "error", code: "unauthorized", message: "Unauthorized" }),
    );

    expect(onError).toHaveBeenCalledOnce();
    expect(onError.mock.calls[0]?.[0]).toBeInstanceOf(SupaplaneError);
    expect(onError.mock.calls[0]?.[0]).toMatchObject({
      code: "unauthorized",
      message: "Unauthorized",
    });
    expect(onEnvelope).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
    expect(driver.helloAck).toBeNull();
  });

  it.each([
    { kind: "rpc_response", rpc: "test", requestId: "1", ok: true, result: { value: 42 } },
    {
      kind: "rpc_response",
      rpc: "test",
      requestId: "1",
      ok: false,
      error: { code: "not_found", message: "Missing" },
    },
  ])("preserves the RPC response discriminator and payload ($ok)", (response) => {
    socket.receive(JSON.stringify(response));

    expect(onEnvelope.mock.calls).toEqual([[response]]);
    expect(onError).not.toHaveBeenCalled();
  });
});

describe("Client connections with reconnect disabled", () => {
  const originalWebSocket = globalThis.WebSocket;
  let client: SupaplaneClient;
  let socket: TestWebSocket;
  let connection: Promise<HelloAckMessage>;

  beforeEach(() => {
    globalThis.WebSocket = TestWebSocket as unknown as typeof WebSocket;
    TestWebSocket.instances = [];
    client = new SupaplaneClient({
      endpoint: "ws://127.0.0.1:17687/ws",
      clientId: "test-client",
      clientType: "cli",
      reconnect: false,
    });
    connection = client.connect();
    socket = TestWebSocket.instances[0]!;
  });

  afterEach(() => {
    client.close();
    globalThis.WebSocket = originalWebSocket;
  });

  it.each([
    { stage: "before opening", open: false, error: false },
    { stage: "during the handshake", open: true, error: false },
    { stage: "after a transport error", open: true, error: true },
  ])("rejects connect() when the socket closes $stage", async ({ open, error }) => {
    const onClose = vi.fn<SupaplaneClientListener<"close">>();
    const onReconnect = vi.fn<SupaplaneClientListener<"reconnecting">>();
    client.on("close", onClose);
    client.on("reconnecting", onReconnect);
    if (open) socket.open();
    if (error) socket.dispatchEvent(new Event("error"));

    socket.close(1008, "Handshake rejected");

    const settled = Promise.race([connection, Promise.resolve("pending")]);
    await expect(settled).rejects.toBeInstanceOf(SupaplaneError);
    await expect(settled).rejects.toMatchObject({
      code: "unknown",
      message: "WebSocket closed before hello_ack",
    });
    expect(onClose.mock.calls).toEqual([[{ code: 1008, reason: "Handshake rejected" }]]);
    expect(onReconnect).not.toHaveBeenCalled();
    expect(client.isConnected).toBe(false);
    expect(client.helloAck).toBeNull();
    expect(TestWebSocket.instances).toHaveLength(1);
  });

  it("advertises event support and immediately establishes the default firehose", async () => {
    socket.open();
    expect(JSON.parse(socket.sent[0]!)).toMatchObject({
      type: "hello",
      capabilities: { coordinationEvents: true, topicSubscriptions: true },
    });

    socket.receive(JSON.stringify(helloAck));
    await connection;

    expect(JSON.parse(socket.sent[1]!)).toEqual({
      cmd: { type: "subscribe", topics: ["*"] },
    });
  });

  it("keeps a successful connection resolved after the socket closes", async () => {
    socket.open();
    socket.receive(JSON.stringify(helloAck));
    await expect(connection).resolves.toEqual(helloAck);

    socket.close();

    await expect(connection).resolves.toEqual(helloAck);
    expect(client.isConnected).toBe(false);
    expect(TestWebSocket.instances).toHaveLength(1);
  });

  it("preserves explicit cancellation before hello_ack", async () => {
    client.close();

    await expect(connection).rejects.toMatchObject({
      message: "Client closed before hello_ack",
    });
    expect(socket.readyState).toBe(TestWebSocket.CLOSED);
    expect(TestWebSocket.instances).toHaveLength(1);
  });
});

describe("Client RPC contract", () => {
  const originalWebSocket = globalThis.WebSocket;
  let client: SupaplaneClient;
  let socket: TestWebSocket;

  function request(index: number): RpcRequest {
    return RpcRequestSchema.parse(JSON.parse(socket.sent[index]!));
  }

  function reply(rpcRequest: RpcRequest, result: unknown): void {
    socket.receive(JSON.stringify({ ...rpcRequest, kind: "rpc_response", ok: true, result }));
  }

  beforeEach(async () => {
    globalThis.WebSocket = TestWebSocket as unknown as typeof WebSocket;
    TestWebSocket.instances = [];
    client = new SupaplaneClient({
      endpoint: "ws://127.0.0.1:17687/ws",
      clientId: "test-client",
      clientType: "cli",
      reconnect: false,
    });
    const connection = client.connect();
    socket = TestWebSocket.instances[0]!;
    socket.open();
    socket.receive(JSON.stringify(helloAck));
    await connection;
    socket.sent.length = 0;
  });

  afterEach(() => {
    client.close();
    globalThis.WebSocket = originalWebSocket;
  });

  it("correlates concurrent calls to the same RPC when replies arrive out of order", async () => {
    const first = client.rpc("workspace.open", { cwd: "/first" });
    const second = client.rpc("workspace.open", { cwd: "/second" });
    const firstRequest = request(0);
    const secondRequest = request(1);
    expect(socket.sent).toHaveLength(2);
    expect(firstRequest).toEqual({
      rpc: "workspace.open",
      requestId: expect.any(String),
      args: { cwd: "/first" },
    });
    expect(secondRequest).toEqual({
      rpc: "workspace.open",
      requestId: expect.any(String),
      args: { cwd: "/second" },
    });
    expect(firstRequest.requestId).not.toBe(secondRequest.requestId);

    reply(secondRequest, { workspaceId: "ws_second" });
    await expect(second).resolves.toEqual({ workspaceId: "ws_second" });
    await expect(Promise.race([first, Promise.resolve("pending")])).resolves.toBe("pending");

    reply(firstRequest, { workspaceId: "ws_first" });
    await expect(first).resolves.toEqual({ workspaceId: "ws_first" });
  });

  it("omits absent arguments and accepts a successful reply without a result", async () => {
    const pending = client.rpc("providers.list");
    expect(request(0)).toEqual({ rpc: "providers.list", requestId: expect.any(String) });

    reply(request(0), undefined);

    await expect(pending).resolves.toBeUndefined();
  });

  it("rejects only the matching call when the daemon returns an RPC error", async () => {
    const failed = client.rpc("workspace.open", { cwd: "/missing" });
    const successful = client.rpc("providers.list");
    socket.receive(
      JSON.stringify({
        ...request(0),
        kind: "rpc_response",
        ok: false,
        error: { code: "not_found", message: "Workspace missing" },
      }),
    );

    await expect(failed).rejects.toThrow("Workspace missing");
    await expect(Promise.race([successful, Promise.resolve("pending")])).resolves.toBe("pending");

    reply(request(1), []);
    await expect(successful).resolves.toEqual([]);
  });

  it("ignores unknown and duplicate replies while another call is pending", async () => {
    const completed = client.rpc("providers.list");
    const pending = client.rpc("workspaces.list");
    reply(request(0), ["claude"]);
    await expect(completed).resolves.toEqual(["claude"]);

    reply(request(0), ["duplicate"]);
    reply({ rpc: "workspaces.list", requestId: "unknown" }, ["unknown"]);
    await expect(Promise.race([pending, Promise.resolve("pending")])).resolves.toBe("pending");

    reply(request(1), []);
    await expect(pending).resolves.toEqual([]);
    await expect(completed).resolves.toEqual(["claude"]);
  });

  it("rejects every pending RPC when the client is closed", async () => {
    const first = client.rpc("providers.list");
    const second = client.rpc("workspaces.list");
    const results = Promise.allSettled([first, second]);

    client.close();

    expect(await results).toEqual([
      { status: "rejected", reason: expect.objectContaining({ message: "Client closed" }) },
      { status: "rejected", reason: expect.objectContaining({ message: "Client closed" }) },
    ]);
    expect(client.isConnected).toBe(false);
  });
});

describe("WebSocket handshake retries", () => {
  const rejection = { type: "error", code: "unauthorized", message: "Unauthorized" };
  const originalWebSocket = globalThis.WebSocket;
  let driver: WsDriver;
  let scheduled: { callback: () => void; delayMs: number }[];
  let onReconnect: Mock<SupaplaneClientListener<"reconnecting">>;
  let onExhausted: Mock<SupaplaneClientListener<"exhausted">>;

  function socket(): TestWebSocket {
    return TestWebSocket.instances.at(-1)!;
  }

  function retry(): void {
    const next = scheduled.shift();
    expect(next).toBeDefined();
    next!.callback();
  }

  beforeEach(() => {
    globalThis.WebSocket = TestWebSocket as unknown as typeof WebSocket;
    TestWebSocket.instances = [];
    scheduled = [];
    vi.spyOn(globalThis, "setTimeout").mockImplementation((callback, delay) => {
      scheduled.push({ callback: () => callback(), delayMs: delay ?? 0 });
      return 0 as unknown as ReturnType<typeof setTimeout>;
    });
    onReconnect = vi.fn<SupaplaneClientListener<"reconnecting">>();
    onExhausted = vi.fn<SupaplaneClientListener<"exhausted">>();
    driver = new WsDriver({
      endpoint: "ws://127.0.0.1:17687/ws",
      clientId: "test-client",
      clientType: "web",
      capabilities: ClientCapabilitiesSchema.parse({}),
      maxReconnectAttempts: 2,
      reconnectBackoffMs: 100,
    });
    driver.on("reconnecting", onReconnect);
    driver.on("exhausted", onExhausted);
  });

  afterEach(() => {
    driver.close();
    vi.restoreAllMocks();
    globalThis.WebSocket = originalWebSocket;
  });

  it("backs off and exhausts the budget when open sockets never complete the handshake", () => {
    driver.connect();
    for (const delayMs of [100, 200]) {
      socket().open();
      expect(JSON.parse(socket().sent[0]!)).toMatchObject({ type: "hello" });
      socket().close(1008, "Handshake rejected");
      expect(scheduled.map((task) => task.delayMs)).toEqual([delayMs]);
      retry();
    }
    socket().open();
    socket().close(1008, "Handshake rejected");

    expect(onReconnect.mock.calls).toEqual([
      [{ attempt: 1, delayMs: 100 }],
      [{ attempt: 2, delayMs: 200 }],
    ]);
    expect(onExhausted).toHaveBeenCalledOnce();
    expect(scheduled).toEqual([]);
    expect(TestWebSocket.instances).toHaveLength(3);
  });

  it("resets the retry budget after a valid hello_ack", () => {
    driver.connect();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      socket().open();
      socket().close();
      retry();
    }
    socket().open();
    socket().receive(JSON.stringify(helloAck));
    expect(driver.helloAck).toEqual(helloAck);
    socket().close();

    expect(onReconnect).toHaveBeenLastCalledWith({ attempt: 1, delayMs: 100 });
    expect(scheduled.map((task) => task.delayMs)).toEqual([100]);
    expect(onExhausted).not.toHaveBeenCalled();
  });

  it("does not reset the retry budget for an invalid hello_ack", () => {
    driver.on("error", vi.fn<SupaplaneClientListener<"error">>());
    driver.connect();
    socket().open();
    socket().close();
    retry();
    socket().open();
    socket().receive(JSON.stringify({ ...helloAck, protocolVersion: 2 }));
    socket().close();

    expect(onReconnect).toHaveBeenLastCalledWith({ attempt: 2, delayMs: 200 });
    expect(driver.helloAck).toBeNull();
  });

  it("exhausts the retry budget when sockets fail before opening", () => {
    driver.connect();
    socket().close();
    retry();
    socket().close();
    retry();
    socket().close();

    expect(onReconnect.mock.calls).toEqual([
      [{ attempt: 1, delayMs: 100 }],
      [{ attempt: 2, delayMs: 200 }],
    ]);
    expect(onExhausted).toHaveBeenCalledOnce();
    expect(scheduled).toEqual([]);
  });

  it("does not open another socket if closed during backoff", () => {
    driver.connect();
    socket().open();
    socket().close();
    driver.close();
    retry();

    expect(TestWebSocket.instances).toHaveLength(1);
    expect(scheduled).toEqual([]);
    expect(onExhausted).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    "rejects connect immediately on a daemon hello rejection (reconnect=%s)",
    async (reconnect) => {
      const client = new SupaplaneClient({
        endpoint: "ws://127.0.0.1:17687/ws",
        clientId: "test-client",
        clientType: "web",
        reconnect,
      });
      const onError = vi.fn<SupaplaneClientListener<"error">>();
      client.on("error", onError);
      try {
        const connection = client.connect();
        socket().open();
        socket().receive(JSON.stringify(rejection));

        const settled = Promise.race([connection, Promise.resolve("pending")]);
        await expect(settled).rejects.toBeInstanceOf(SupaplaneError);
        await expect(settled).rejects.toMatchObject({
          code: rejection.code,
          message: rejection.message,
        });
        expect(onError).toHaveBeenCalledOnce();

        socket().close(1008, rejection.message);
        expect(scheduled).toEqual([]);
        expect(TestWebSocket.instances).toHaveLength(1);
      } finally {
        client.close();
      }
    },
  );

  it("keeps retrying after an error received on an acknowledged socket", () => {
    const onError = vi.fn<SupaplaneClientListener<"error">>();
    driver.on("error", onError);
    driver.connect();
    socket().open();
    socket().receive(JSON.stringify(helloAck));
    socket().receive(JSON.stringify(rejection));
    socket().close();

    expect(onError).toHaveBeenCalledOnce();
    expect(scheduled.map((task) => task.delayMs)).toEqual([100]);

    retry();
    socket().open();
    socket().receive(JSON.stringify(rejection));
    socket().close(1008, rejection.message);

    expect(onError).toHaveBeenCalledTimes(2);
    expect(scheduled).toEqual([]);
  });

  it.each([0, 2])("rejects a pending client connection after %i retries", async (attempts) => {
    const client = new SupaplaneClient({
      endpoint: "ws://127.0.0.1:17687/ws",
      clientId: "test-client",
      clientType: "web",
      maxReconnectAttempts: attempts,
    });
    try {
      const connection = client.connect();
      for (let attempt = 0; attempt < attempts; attempt += 1) {
        socket().open();
        socket().close(1008, "Handshake rejected");
        retry();
      }
      socket().open();
      socket().close(1008, "Handshake rejected");

      await expect(Promise.race([connection, Promise.resolve("pending")])).rejects.toMatchObject({
        message: "WebSocket reconnect attempts exhausted",
      });
    } finally {
      client.close();
    }
  });

  it("replays narrowed topics instead of restoring the default firehose", () => {
    driver.close();
    driver = new WsDriver({
      endpoint: "ws://127.0.0.1:17687/ws",
      clientId: "scoped-client",
      clientType: "web",
      capabilities: ClientCapabilitiesSchema.parse({ topicSubscriptions: true }),
      reconnectBackoffMs: 100,
    });
    driver.connect();
    socket().open();
    socket().receive(JSON.stringify(helloAck));
    expect(JSON.parse(socket().sent[1]!)).toEqual({
      cmd: { type: "subscribe", topics: ["*"] },
    });

    driver.send({ cmd: { type: "subscribe", topics: ["project:alpha"] } });
    expect(driver.subscribedTopics).toEqual(["project:alpha"]);
    expect(
      socket()
        .sent.slice(2)
        .map((frame) => JSON.parse(frame)),
    ).toEqual([
      { cmd: { type: "unsubscribe", topics: ["*"] } },
      { cmd: { type: "subscribe", topics: ["project:alpha"] } },
    ]);
    socket().close();
    retry();
    socket().open();
    socket().receive(JSON.stringify(helloAck));

    expect(JSON.parse(socket().sent[1]!)).toEqual({
      cmd: { type: "subscribe", topics: ["project:alpha"] },
    });
    expect(driver.subscribedTopics).toEqual(["project:alpha"]);
  });

  it("resolves a pending client connection when a retry completes the handshake", async () => {
    const client = new SupaplaneClient({
      endpoint: "ws://127.0.0.1:17687/ws",
      clientId: "test-client",
      clientType: "web",
      maxReconnectAttempts: 1,
    });
    try {
      const connection = client.connect();
      socket().open();
      socket().close();
      retry();
      socket().open();
      socket().receive(JSON.stringify(helloAck));

      await expect(connection).resolves.toEqual(helloAck);
    } finally {
      client.close();
    }
  });
});
