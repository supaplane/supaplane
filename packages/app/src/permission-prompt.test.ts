import { describe, expect, it } from "vitest";
import type { AgentEvent } from "@echohello/protocol";

import {
  pendingPermission,
  permissionEventFromSession,
  permissionResolveCommand,
  sessionNeedsAttention,
  upsertPermissionEvent,
} from "./permission-prompt.js";
import type { SessionState } from "@echohello/protocol";

const OPTIONS = {
  options: [
    { optionId: "once", name: "Allow once", kind: "allow_once" },
    { optionId: "always", name: "Always allow", kind: "allow_always" },
    { optionId: "no", name: "Reject", kind: "reject_once" },
  ],
};

function permission(requestId: string, reason: string, payload: unknown): AgentEvent {
  return {
    type: "permission_request",
    sessionId: "session-1",
    requestId,
    reason,
    payload,
    ts: 1,
  };
}

describe("pending mobile permission", () => {
  it("shows the latest request and the choices the provider offered", () => {
    const pending = pendingPermission(
      [
        permission("perm_old", "earlier edit", OPTIONS),
        permission("perm_new", "run bun test", OPTIONS),
      ],
      "waiting",
    );

    expect(pending).toEqual({
      requestId: "perm_new",
      reason: "run bun test",
      choices: [
        { decision: "allow", label: "Allow once" },
        { decision: "always_allow", label: "Always allow" },
        { decision: "deny", label: "Reject" },
      ],
    });
  });

  it("keeps a resolved request out of the decision card", () => {
    const events = [permission("perm_1", "run bun test", OPTIONS)];
    expect(pendingPermission(events, "running")).toBeNull();
    expect(pendingPermission(events, "idle")).toBeNull();
    expect(pendingPermission([], "waiting")).toBeNull();
  });

  it("offers allow and deny when the payload has no option list", () => {
    expect(
      pendingPermission([permission("perm_1", "edit file", { toolCall: {} })], "waiting"),
    ).toEqual({
      requestId: "perm_1",
      reason: "edit file",
      choices: [
        { decision: "allow", label: "Allow once" },
        { decision: "deny", label: "Deny" },
      ],
    });
  });

  it("omits choices the provider did not offer", () => {
    const pending = pendingPermission(
      [
        permission("perm_1", "read secrets", {
          options: [{ optionId: "never", kind: "reject_always", name: "Never" }],
        }),
      ],
      "waiting",
    );
    expect(pending?.choices).toEqual([{ decision: "deny", label: "Never" }]);
  });

  it("maps a lone allow-always option onto allow", () => {
    const pending = pendingPermission(
      [
        permission("perm_1", "write file", {
          options: [{ optionId: "always", kind: "allow_always" }],
        }),
      ],
      "waiting",
    );
    expect(pending?.choices).toEqual([{ decision: "allow", label: "Always allow" }]);
  });

  it("builds the resolve command for the open request", () => {
    expect(permissionResolveCommand("perm_1", "deny")).toEqual({
      type: "permission.resolve",
      requestId: "perm_1",
      decision: "deny",
    });
  });

  it("marks only a waiting session as needing attention", () => {
    expect(sessionNeedsAttention("waiting")).toBe(true);
    expect(sessionNeedsAttention("running")).toBe(false);
    expect(sessionNeedsAttention(null)).toBe(false);
  });

  it("rebuilds a permission event from a waiting session snapshot", () => {
    const session = {
      sessionId: "session-1",
      workspaceId: "ws-1",
      providerId: "acp",
      status: "waiting",
      startedAt: 1,
      updatedAt: 2,
      forkCount: 0,
      pendingPermission: {
        requestId: "perm_1",
        reason: "edit file",
        payload: OPTIONS,
        ts: 9,
      },
    } satisfies SessionState;

    expect(permissionEventFromSession(session)).toEqual({
      ...permission("perm_1", "edit file", OPTIONS),
      ts: 9,
    });
    expect(
      permissionEventFromSession({ ...session, status: "running", pendingPermission: undefined }),
    ).toBeNull();
  });

  it("upserts a hydrated permission without duplicating the same request id", () => {
    const first = permission("perm_1", "old", OPTIONS);
    const second = permission("perm_1", "new", OPTIONS);
    expect(upsertPermissionEvent([first], second)).toEqual([second]);
    expect(upsertPermissionEvent([], second)).toEqual([second]);
  });
});
