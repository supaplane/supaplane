import { describe, expect, it } from "vitest";

import { SupaplaneError } from "@echohello/protocol";

import {
  DIRECT_CONNECTION_HINT,
  DIRECT_CONNECTION_PLACEHOLDER,
  DIRECT_DAEMON_WS_PORT,
  connectionFailureKind,
  connectionFailureRecovery,
  directConnectionLede,
  handshakeFailureRecovery,
  invalidAddressRecovery,
  unreachableHostRecovery,
} from "./direct-connection-guidance.js";

describe("direct connection guidance", () => {
  it("uses the daemon default port in the example endpoint", () => {
    expect(DIRECT_DAEMON_WS_PORT).toBe("17687");
    expect(DIRECT_CONNECTION_PLACEHOLDER).toBe("ws://192.168.1.10:17687/ws");
    expect(DIRECT_CONNECTION_PLACEHOLDER).not.toContain("7700");
  });

  it("tells a first launch how the phone can reach the daemon", () => {
    const lede = directConnectionLede();
    expect(lede).toContain("Run the Supaplane daemon");
    expect(lede).toContain("17687");
    expect(lede).toContain("supaplane daemon start --host 0.0.0.0");
    expect(lede).toContain("127.0.0.1 works only on the computer itself");
    expect(lede).not.toContain("7700");
  });

  it("names the field as the daemon WebSocket URL", () => {
    expect(DIRECT_CONNECTION_HINT).toContain("WebSocket URL");
  });
});

describe("direct connection failure recovery", () => {
  it("tells the user to correct an address that is not a WebSocket URL", () => {
    const copy = invalidAddressRecovery();
    expect(copy).toContain("ws:// or wss://");
    expect(copy).toContain(DIRECT_CONNECTION_PLACEHOLDER);
    expect(copy).toContain("stays in the field");
    expect(copy).toContain("connect again");
  });

  it("treats a socket error and exhausted reconnects as an unreachable host", () => {
    const refused = new Error("WebSocket error connecting to ws://10.0.0.8:17687/ws");
    const exhausted = new Error("WebSocket reconnect attempts exhausted");
    expect(connectionFailureKind(refused)).toBe("unreachable");
    expect(connectionFailureKind(exhausted)).toBe("unreachable");
    expect(connectionFailureKind(new Error("getaddrinfo ENOTFOUND mac.local"))).toBe("unreachable");
    const copy = connectionFailureRecovery(refused);
    expect(copy).toBe(unreachableHostRecovery());
    expect(copy).toContain("supaplane daemon start --host 0.0.0.0");
    expect(copy).toContain("127.0.0.1 works only on the computer itself");
    expect(copy).toContain("Connect again to retry");
  });

  it("treats a dropped hello and a daemon rejection as a failed handshake", () => {
    const closed = new Error("WebSocket closed before hello_ack");
    const envelope = new Error("Invalid server envelope");
    const rejected = new SupaplaneError({ code: "unauthorized", message: "pairing required" });
    expect(connectionFailureKind(closed)).toBe("handshake");
    expect(connectionFailureKind(envelope)).toBe("handshake");
    expect(connectionFailureKind(rejected)).toBe("handshake");
    const copy = connectionFailureRecovery(rejected);
    expect(copy).toBe(handshakeFailureRecovery());
    expect(copy).toContain("/ws");
    expect(copy).toContain("Connect again to retry");
    expect(copy).not.toContain("pairing required");
  });
});
