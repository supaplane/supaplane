import { describe, expect, it } from "vitest";

import {
  EnvelopeSchema,
  RpcRequestSchema,
  ServerEnvelopeSchema,
  SUPAPLANE_PROTOCOL_VERSION,
} from "./messages.js";

const FIXED_TS = 1719446400000;

const RPC_RESPONSE = {
  kind: "rpc_response" as const,
  rpc: "provider.list",
  requestId: "req-1",
  ok: true,
  result: { providers: ["claude"] },
};

describe("envelope schema", () => {
  it("keeps the rpc_response discriminator and payload", () => {
    expect(EnvelopeSchema.parse(RPC_RESPONSE)).toStrictEqual(RPC_RESPONSE);
  });

  it("keeps a failed rpc_response payload", () => {
    const failed = {
      kind: "rpc_response" as const,
      rpc: "provider.models",
      requestId: "req-2",
      ok: false,
      error: { code: "unknown_provider", message: "Unknown provider" },
    };
    expect(EnvelopeSchema.parse(failed)).toStrictEqual(failed);
  });

  it("rejects a frame carrying an unknown discriminator", () => {
    expect(() =>
      EnvelopeSchema.parse({
        kind: "totally_bogus",
        rpc: "provider.list",
        requestId: "req-3",
      }),
    ).toThrow();
  });

  it("rejects an rpc_response that is missing its payload fields", () => {
    expect(() => EnvelopeSchema.parse({ kind: "rpc_response", rpc: "provider.list" })).toThrow();
  });

  it("parses an rpc request", () => {
    const request = { rpc: "provider.list", requestId: "req-4", args: { limit: 10 } };
    expect(EnvelopeSchema.parse(request)).toStrictEqual(request);
  });

  it("parses a hello frame", () => {
    const hello = {
      type: "hello" as const,
      clientId: "client-1",
      clientType: "cli" as const,
      protocolVersion: SUPAPLANE_PROTOCOL_VERSION,
    };
    expect(EnvelopeSchema.parse(hello)).toStrictEqual({
      ...hello,
      capabilities: {
        reconnect: true,
        binaryFrames: true,
        compressedStreams: false,
        voiceInput: false,
        pushNotifications: false,
        webauthn: false,
      },
    });
  });

  it("parses a hello_ack frame", () => {
    const ack = {
      type: "hello_ack" as const,
      serverId: "server-1",
      serverVersion: "0.0.0",
      protocolVersion: SUPAPLANE_PROTOCOL_VERSION,
      capabilities: { providers: ["claude"], relay: false, worktrees: true },
      daemon: { startedAt: FIXED_TS, platform: "darwin", arch: "arm64" },
    };
    expect(EnvelopeSchema.parse(ack)).toStrictEqual({
      ...ack,
      capabilities: {
        providers: ["claude"],
        relay: false,
        worktrees: true,
        coordination: false,
        scheduling: false,
        voice: false,
        settingsSync: false,
      },
    });
  });

  it("parses a command frame", () => {
    const command = { cmd: { type: "ping" as const, ts: FIXED_TS } };
    expect(EnvelopeSchema.parse(command)).toStrictEqual(command);
  });

  it("parses an event frame", () => {
    const event = { event: { kind: "pong" as const, ts: FIXED_TS } };
    expect(EnvelopeSchema.parse(event)).toStrictEqual(event);
  });

  it("rejects a command that is not wrapped in cmd", () => {
    expect(() => EnvelopeSchema.parse({ type: "ping", ts: FIXED_TS })).toThrow();
  });
});

describe("server envelope schema", () => {
  it("keeps the rpc_response discriminator and payload", () => {
    expect(ServerEnvelopeSchema.parse(RPC_RESPONSE)).toStrictEqual(RPC_RESPONSE);
  });

  it("rejects a frame carrying an unknown discriminator", () => {
    expect(() => ServerEnvelopeSchema.parse({ kind: "totally_bogus", rpc: "x" })).toThrow();
  });
});

describe("rpc request schema", () => {
  it("rejects unknown top-level keys", () => {
    expect(() =>
      RpcRequestSchema.parse({ rpc: "provider.list", requestId: "req-5", kind: "rpc_response" }),
    ).toThrow();
  });
});
