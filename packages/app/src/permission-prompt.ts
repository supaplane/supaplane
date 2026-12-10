import type { AgentEvent, ClientCommand, SessionState } from "@echohello/protocol";

export type PermissionDecisionName = "allow" | "deny" | "always_allow";

export interface PermissionChoice {
  decision: PermissionDecisionName;
  label: string;
}

export interface PendingPermission {
  requestId: string;
  reason: string;
  choices: readonly PermissionChoice[];
}

interface OfferedOption {
  kind: string;
  name: string | null;
}

/**
 * The latest permission is actionable only while the session is waiting.
 * A later running or idle status means the daemon already resolved it.
 */
export function pendingPermission(
  events: readonly AgentEvent[],
  status: SessionState["status"] | null,
): PendingPermission | null {
  if (status !== "waiting") return null;
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event?.type !== "permission_request") continue;
    return {
      requestId: event.requestId,
      reason: event.reason,
      choices: choicesFromPayload(event.payload),
    };
  }
  return null;
}

export function permissionResolveCommand(
  requestId: string,
  decision: PermissionDecisionName,
): ClientCommand {
  return { type: "permission.resolve", requestId, decision };
}

export function sessionNeedsAttention(status: SessionState["status"] | null | undefined): boolean {
  return status === "waiting";
}

/**
 * Rebuild the live permission_request event from session.list / session_state.
 * The daemon's PermissionGate is the source of truth after a reconnect.
 */
export function permissionEventFromSession(session: SessionState): AgentEvent | null {
  const pending = session.pendingPermission;
  if (session.status !== "waiting" || pending === undefined) return null;
  return {
    type: "permission_request",
    sessionId: session.sessionId,
    requestId: pending.requestId,
    reason: pending.reason,
    payload: pending.payload,
    ts: pending.ts,
  };
}

/** Keep at most one hydrated permission_request per request id in the transcript. */
export function upsertPermissionEvent(
  events: readonly AgentEvent[],
  event: AgentEvent,
): AgentEvent[] {
  if (event.type !== "permission_request") return [...events, event];
  const without = events.filter(
    (existing) =>
      !(existing.type === "permission_request" && existing.requestId === event.requestId),
  );
  return [...without, event];
}

function choicesFromPayload(payload: unknown): PermissionChoice[] {
  const options = readOptions(payload);
  if (options === null) {
    return [
      { decision: "allow", label: "Allow once" },
      { decision: "deny", label: "Deny" },
    ];
  }

  const allowOnce = options.find((option) => option.kind === "allow_once");
  const allowAlways = options.find((option) => option.kind === "allow_always");
  const reject =
    options.find((option) => option.kind === "reject_once") ??
    options.find((option) => option.kind === "reject_always");
  const choices: PermissionChoice[] = [];
  if (allowOnce !== undefined) {
    choices.push({ decision: "allow", label: allowOnce.name ?? "Allow once" });
  }
  if (allowAlways !== undefined) {
    choices.push({
      decision: allowOnce === undefined ? "allow" : "always_allow",
      label: allowAlways.name ?? "Always allow",
    });
  }
  if (reject !== undefined) {
    choices.push({ decision: "deny", label: reject.name ?? "Deny" });
  }
  return choices;
}

function readOptions(payload: unknown): OfferedOption[] | null {
  if (typeof payload !== "object" || payload === null || !("options" in payload)) return null;
  const { options } = payload;
  if (!Array.isArray(options)) return null;
  const parsed: OfferedOption[] = [];
  for (const option of options) {
    if (typeof option !== "object" || option === null || !("kind" in option)) continue;
    if (typeof option.kind !== "string") continue;
    const name =
      "name" in option && typeof option.name === "string" && option.name.length > 0
        ? option.name
        : null;
    parsed.push({ kind: option.kind, name });
  }
  return parsed;
}
