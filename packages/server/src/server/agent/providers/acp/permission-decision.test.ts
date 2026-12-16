import { describe, expect, it } from "vitest";

import type { SessionScopedEvent } from "../../agent-sdk-types.js";
import {
  PermissionGate,
  automaticPermissionOutcome,
  interactivePermissionOutcome,
  parsePermissionApproval,
  respondToAcpPermission,
} from "./permission-decision.js";

const OPTIONS = [
  { optionId: "once", kind: "allow_once" },
  { optionId: "always", kind: "allow_always" },
  { optionId: "no", kind: "reject_once" },
  { optionId: "never", kind: "reject_always" },
] as const;

describe("ACP permission decisions", () => {
  it("parses the two approval modes", () => {
    expect(parsePermissionApproval("automatic")).toBe("automatic");
    expect(parsePermissionApproval("interactive")).toBe("interactive");
    expect(() => parsePermissionApproval("ask")).toThrow(/approval/);
  });

  it("keeps the automatic allow-once selection", () => {
    expect(automaticPermissionOutcome(OPTIONS)).toEqual({
      outcome: "selected",
      optionId: "once",
    });
    expect(
      automaticPermissionOutcome([
        { optionId: "always", kind: "allow_always" },
        { optionId: "no", kind: "reject_once" },
      ]),
    ).toEqual({ outcome: "selected", optionId: "always" });
    expect(automaticPermissionOutcome([{ optionId: "custom", kind: "other" }])).toEqual({
      outcome: "selected",
      optionId: "custom",
    });
    expect(automaticPermissionOutcome([])).toEqual({ outcome: "cancelled" });
  });

  it("maps allow, deny, and always_allow onto the offered options", () => {
    expect(interactivePermissionOutcome(OPTIONS, "allow")).toEqual({
      outcome: "selected",
      optionId: "once",
    });
    expect(interactivePermissionOutcome(OPTIONS, "always_allow")).toEqual({
      outcome: "selected",
      optionId: "always",
    });
    expect(interactivePermissionOutcome(OPTIONS, "deny")).toEqual({
      outcome: "selected",
      optionId: "no",
    });
  });

  it("falls back within the same decision and cancels when nothing matches", () => {
    expect(
      interactivePermissionOutcome([{ optionId: "always", kind: "allow_always" }], "allow"),
    ).toEqual({ outcome: "selected", optionId: "always" });
    expect(
      interactivePermissionOutcome([{ optionId: "once", kind: "allow_once" }], "always_allow"),
    ).toEqual({ outcome: "selected", optionId: "once" });
    expect(
      interactivePermissionOutcome([{ optionId: "never", kind: "reject_always" }], "deny"),
    ).toEqual({ outcome: "selected", optionId: "never" });
    expect(
      interactivePermissionOutcome([{ optionId: "once", kind: "allow_once" }], "deny"),
    ).toEqual({ outcome: "cancelled" });
  });

  it("holds an interactive request until the client decides", async () => {
    const gate = new PermissionGate();
    const events: SessionScopedEvent[] = [];
    const pending = respondToAcpPermission({
      options: OPTIONS,
      approval: "interactive",
      requestId: "perm_1",
      gate,
      emit: (event) => {
        events.push(event);
      },
      reason: "edit file",
      payload: { tool: "edit" },
      now: 10,
    });

    expect(events.map((event) => (event.type === "status" ? event.status : event.type))).toEqual([
      "permission_request",
      "waiting",
    ]);
    expect(gate.decide("perm_1", "deny")).toEqual({ outcome: "selected", optionId: "no" });
    await expect(pending).resolves.toEqual({ outcome: "selected", optionId: "no" });
    expect(events.at(-1)).toMatchObject({ type: "status", status: "running" });
  });

  it("answers an automatic request without waiting", async () => {
    const gate = new PermissionGate();
    const events: SessionScopedEvent[] = [];
    await expect(
      respondToAcpPermission({
        options: OPTIONS,
        approval: "automatic",
        requestId: "1",
        gate,
        emit: (event) => {
          events.push(event);
        },
        reason: "edit file",
        payload: { tool: "edit" },
        now: 10,
      }),
    ).resolves.toEqual({ outcome: "selected", optionId: "once" });
    expect(events.map((event) => event.type)).toEqual(["permission_request"]);
    expect(gate.has("1")).toBe(false);
  });

  it("rejects an unknown or repeated decision and cancels on disposal", async () => {
    const gate = new PermissionGate();
    const events: SessionScopedEvent[] = [];
    const pending = respondToAcpPermission({
      options: OPTIONS,
      approval: "interactive",
      requestId: "perm_1",
      gate,
      emit: (event) => {
        events.push(event);
      },
      reason: "edit file",
      payload: { tool: "edit" },
      now: 10,
    });

    expect(() => gate.wait("perm_1", OPTIONS, { reason: "again", payload: {}, ts: 11 })).toThrow(
      /already pending/,
    );
    expect(gate.list()).toEqual([
      {
        requestId: "perm_1",
        reason: "edit file",
        payload: { tool: "edit" },
        ts: 10,
        options: OPTIONS,
      },
    ]);
    gate.cancelAll();
    await expect(pending).resolves.toEqual({ outcome: "cancelled" });
    expect(events.filter((event) => event.type === "status")).toEqual([
      { type: "status", status: "waiting", ts: 10 },
    ]);
    expect(gate.list()).toEqual([]);
    expect(() => gate.decide("perm_1", "allow")).toThrow(/Unknown permission request/);
  });

  it("cancels an aborted request, leaves the session idle and drops the stale decision", async () => {
    const gate = new PermissionGate();
    const events: SessionScopedEvent[] = [];
    const pending = respondToAcpPermission({
      options: OPTIONS,
      approval: "interactive",
      requestId: "perm_1",
      gate,
      emit: (event) => {
        events.push(event);
      },
      reason: "edit file",
      payload: { tool: "edit" },
      now: 10,
    });

    gate.abortAll();
    await expect(pending).resolves.toEqual({ outcome: "cancelled" });
    expect(events.filter((event) => event.type === "status").map((event) => event.status)).toEqual([
      "waiting",
      "idle",
    ]);
    expect(gate.list()).toEqual([]);
    expect(gate.has("perm_1")).toBe(false);
    expect(() => gate.decide("perm_1", "allow")).toThrow(/Unknown permission request/);
  });
});
