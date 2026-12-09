import { describe, expect, it } from "vitest";

import { navigationTarget, redirectHref, startupHref } from "./startup-route.js";

describe("startup route", () => {
  it("sends a cold start to the connection form", () => {
    expect(startupHref("idle")).toBe("/connect");
    expect(startupHref("disconnected")).toBe("/connect");
    expect(startupHref("error")).toBe("/connect");
    expect(startupHref("exhausted")).toBe("/connect");
  });

  it("sends an opening or live connection to the workspace list", () => {
    expect(startupHref("connecting")).toBe("/sessions");
    expect(startupHref("connected")).toBe("/sessions");
    expect(startupHref("reconnecting")).toBe("/sessions");
  });

  it("does not navigate until the root navigator is ready", () => {
    expect(navigationTarget("/", "idle", false)).toBeNull();
    expect(navigationTarget("/connect", "idle", false)).toBeNull();
    expect(navigationTarget("/connect", "connecting", false)).toBeNull();
    expect(navigationTarget("/", "idle", true)).toBe("/connect");
  });

  it("leaves a direct connection route on the setup form when storage is empty", () => {
    expect(redirectHref("/connect", "idle")).toBeNull();
    expect(redirectHref("/connect/", "error")).toBeNull();
  });

  it("routes the entry and the connection form to the workspace list once a saved connection opens", () => {
    expect(redirectHref("/", "connecting")).toBe("/sessions");
    expect(redirectHref("/index", "connected")).toBe("/sessions");
    expect(redirectHref("/connect", "reconnecting")).toBe("/sessions");
  });

  it("returns a dropped connection to the setup form from the list, a session, and the chat sheet", () => {
    expect(redirectHref("/sessions", "error")).toBe("/connect");
    expect(redirectHref("/session/ws-1", "exhausted")).toBe("/connect");
    expect(redirectHref("/chat-options", "disconnected")).toBe("/connect");
  });

  it("keeps a live session and the chat sheet while the socket stays up", () => {
    expect(redirectHref("/sessions", "connected")).toBeNull();
    expect(redirectHref("/session/ws-1", "reconnecting")).toBeNull();
    expect(redirectHref("/chat-options", "connecting")).toBeNull();
  });
});
