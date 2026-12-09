import { describe, expect, it } from "vitest";

import { BLANK_DAEMON_ENDPOINT, connectionDraft, reconnectsToSavedHost } from "./saved-host.js";

const saved = { endpoint: "ws://192.168.1.10:17687/ws", label: "Work Mac" };

describe("saved host", () => {
  it("resets the setup form when nothing is saved", () => {
    expect(connectionDraft(null)).toEqual({ endpoint: BLANK_DAEMON_ENDPOINT, label: "" });
  });

  it("keeps the saved address on the setup form", () => {
    expect(connectionDraft(saved)).toEqual(saved);
  });

  it("reconnects only while a saved host is waiting", () => {
    expect(reconnectsToSavedHost("idle", saved)).toBe(true);
    expect(reconnectsToSavedHost("disconnected", saved)).toBe(true);
    expect(reconnectsToSavedHost("idle", null)).toBe(false);
    expect(reconnectsToSavedHost("disconnected", null)).toBe(false);
    expect(reconnectsToSavedHost("error", saved)).toBe(false);
    expect(reconnectsToSavedHost("exhausted", saved)).toBe(false);
    expect(reconnectsToSavedHost("connected", saved)).toBe(false);
  });
});
