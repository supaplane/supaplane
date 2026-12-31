import { describe, expect, it } from "vitest";

import {
  ClientCapabilitiesSchema,
  EnvelopeSchema,
  HelloMessageSchema,
  isCoordinationOnlyEvent,
  isCoordinationOnlyEventKind,
  RpcRequestSchema,
  ServerEnvelopeSchema,
  SUPAPLANE_PROTOCOL_VERSION,
  type ServerEvent,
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
        coordinationEvents: false,
        topicSubscriptions: false,
      },
    });
  });

  it("defaults post-v1 capability flags to false for an already-shipped client", () => {
    const capabilities = ClientCapabilitiesSchema.parse({});
    expect(capabilities.coordinationEvents).toBe(false);
    expect(capabilities.topicSubscriptions).toBe(false);
  });

  it("round-trips advertised post-v1 capability support through a hello envelope", () => {
    const hello = {
      type: "hello" as const,
      clientId: "client-new",
      clientType: "web" as const,
      protocolVersion: SUPAPLANE_PROTOCOL_VERSION,
      capabilities: { coordinationEvents: true, topicSubscriptions: true },
    };
    const parsed = EnvelopeSchema.parse(hello);
    expect(parsed).toMatchObject({
      type: "hello",
      capabilities: { coordinationEvents: true, topicSubscriptions: true },
    });
  });

  it("fills absent hello capabilities with legacy false flags", () => {
    const parsed = HelloMessageSchema.parse({
      type: "hello",
      clientId: "client-legacy",
      clientType: "cli",
      protocolVersion: SUPAPLANE_PROTOCOL_VERSION,
    });
    expect(parsed.capabilities.coordinationEvents).toBe(false);
    expect(parsed.capabilities.topicSubscriptions).toBe(false);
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
        projectContext: false,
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

describe("coordination-only event negotiation", () => {
  it("marks project_state and worker_report as coordination-only kinds", () => {
    expect(isCoordinationOnlyEventKind("project_state")).toBe(true);
    expect(isCoordinationOnlyEventKind("worker_report")).toBe(true);
  });

  it.each(["event", "session_state", "workspace_state", "ping", "pong"] as const)(
    "does not mark the shipped %s kind as coordination-only",
    (kind) => {
      expect(isCoordinationOnlyEventKind(kind)).toBe(false);
    },
  );

  it("classifies parsed coordination event payloads", () => {
    const projectEvent = {
      kind: "project_state" as const,
      project: {
        projectId: "prj_1",
        name: "Alpha",
        rootCwd: "/tmp/alpha",
        updatedAt: FIXED_TS,
      },
    };
    const reportEvent = {
      kind: "worker_report" as const,
      report: {
        reportId: "rpt_1",
        sessionId: "ses_1",
        projectId: "prj_1",
        kind: "checkpoint" as const,
        summary: "done",
        createdAt: FIXED_TS,
      },
    };
    expect(isCoordinationOnlyEvent(projectEvent)).toBe(true);
    expect(isCoordinationOnlyEvent(reportEvent)).toBe(true);

    const legacyEvent: ServerEvent = { kind: "ping", ts: FIXED_TS };
    expect(isCoordinationOnlyEvent(legacyEvent)).toBe(false);
  });

  it("parses both post-v1 coordination variants inside an envelope", () => {
    const projectEnvelope = {
      event: {
        kind: "project_state" as const,
        project: {
          projectId: "prj_2",
          name: "Beta",
          rootCwd: "/tmp/beta",
          updatedAt: FIXED_TS,
        },
      },
    };
    const reportEnvelope = {
      event: {
        kind: "worker_report" as const,
        report: {
          reportId: "rpt_2",
          sessionId: "ses_2",
          projectId: "prj_2",
          kind: "done" as const,
          summary: "shipped",
          createdAt: FIXED_TS,
        },
      },
    };
    expect(EnvelopeSchema.parse(projectEnvelope)).toMatchObject(projectEnvelope);
    expect(EnvelopeSchema.parse(reportEnvelope)).toMatchObject(reportEnvelope);
    expect(ServerEnvelopeSchema.parse(projectEnvelope)).toMatchObject(projectEnvelope);
    expect(ServerEnvelopeSchema.parse(reportEnvelope)).toMatchObject(reportEnvelope);
  });
});

describe("envelope union ordering", () => {
  it("routes an rpc_response frame to the response variant, not the trailing rpc request", () => {
    const frame = {
      kind: "rpc_response" as const,
      rpc: "provider.list",
      requestId: "req-order-1",
      ok: true,
      result: { providers: [] },
    };
    const parsed = EnvelopeSchema.parse(frame);
    expect(parsed).toMatchObject({ kind: "rpc_response", ok: true });
    expect(RpcRequestSchema.safeParse(frame).success).toBe(false);
  });

  it("parses a bare rpc frame as the trailing RpcRequestSchema member", () => {
    const frame = { rpc: "provider.list", requestId: "req-order-2" };
    const parsed = EnvelopeSchema.parse(frame);
    expect(parsed).toEqual(frame);
    expect(RpcRequestSchema.parse(frame)).toEqual(frame);
  });
});
