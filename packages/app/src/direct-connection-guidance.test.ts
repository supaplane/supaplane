import { describe, expect, it } from "vitest";

import {
  DIRECT_CONNECTION_HINT,
  DIRECT_CONNECTION_PLACEHOLDER,
  DIRECT_DAEMON_WS_PORT,
  directConnectionLede,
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
