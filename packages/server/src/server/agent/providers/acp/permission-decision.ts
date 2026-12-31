import { AgentError } from "@echohello/protocol";

import type { PermissionDecision, SessionScopedEvent } from "../../agent-sdk-types.js";
import type { PolicyDecision, ToolEvaluationInput } from "../../session-policy-gate.js";

/** Narrow policy evaluator seam satisfied by `SessionPolicyGate`. */
export interface ToolPolicyEvaluator {
  evaluateToolCall(input: ToolEvaluationInput): PolicyDecision;
}

export type PermissionApproval = "automatic" | "interactive";

export interface AcpPermissionChoice {
  optionId: string;
  kind: string;
}

export type PermissionOutcome =
  | { outcome: "selected"; optionId: string }
  | { outcome: "cancelled" };

type GateResult = PermissionOutcome | { outcome: "dropped" } | { outcome: "aborted" };

export interface PendingPermissionSnapshot {
  requestId: string;
  reason: string;
  payload: unknown;
  ts: number;
  options: readonly AcpPermissionChoice[];
}

interface PendingPermission {
  options: readonly AcpPermissionChoice[];
  reason: string;
  payload: unknown;
  ts: number;
  resolve: (result: GateResult) => void;
}

/**
 * ACP providers approve automatically unless config sets
 * `providerParams.approval` to `interactive`.
 */
export function parsePermissionApproval(value: unknown): PermissionApproval {
  if (value === "automatic" || value === "interactive") return value;
  throw new AgentError({
    code: "bad_request",
    message: 'providerParams.approval must be "automatic" or "interactive"',
  });
}

/** Current local-first selection: allow once, then allow always, then the first option. */
export function automaticPermissionOutcome(
  options: readonly AcpPermissionChoice[],
): PermissionOutcome {
  const allow =
    options.find((option) => option.kind === "allow_once") ??
    options.find((option) => option.kind === "allow_always") ??
    options[0];
  if (allow === undefined) return { outcome: "cancelled" };
  return { outcome: "selected", optionId: allow.optionId };
}

/** Map a client decision onto the options the agent offered. */
export function interactivePermissionOutcome(
  options: readonly AcpPermissionChoice[],
  decision: PermissionDecision,
): PermissionOutcome {
  const selected = optionForDecision(options, decision);
  if (selected === undefined) return { outcome: "cancelled" };
  return { outcome: "selected", optionId: selected.optionId };
}

/** Immediate policy denial selection: reject_once, then reject_always, else cancelled. */
export function rejectPermissionOutcome(
  options: readonly AcpPermissionChoice[],
): PermissionOutcome {
  return interactivePermissionOutcome(options, "deny");
}

function optionForDecision(
  options: readonly AcpPermissionChoice[],
  decision: PermissionDecision,
): AcpPermissionChoice | undefined {
  if (decision === "deny") {
    return (
      options.find((option) => option.kind === "reject_once") ??
      options.find((option) => option.kind === "reject_always")
    );
  }
  if (decision === "always_allow") {
    return (
      options.find((option) => option.kind === "allow_always") ??
      options.find((option) => option.kind === "allow_once")
    );
  }
  return (
    options.find((option) => option.kind === "allow_once") ??
    options.find((option) => option.kind === "allow_always")
  );
}

/**
 * Holds interactive ACP permission requests until `permission.resolve` or session disposal.
 */
export class PermissionGate {
  readonly #pending = new Map<string, PendingPermission>();

  has(requestId: string): boolean {
    return this.#pending.has(requestId);
  }

  /** Still-open requests for late joiners and session.list hydration. */
  list(): PendingPermissionSnapshot[] {
    return [...this.#pending.entries()].map(([requestId, pending]) => ({
      requestId,
      reason: pending.reason,
      payload: pending.payload,
      ts: pending.ts,
      options: pending.options,
    }));
  }

  wait(
    requestId: string,
    options: readonly AcpPermissionChoice[],
    details: { reason: string; payload: unknown; ts: number },
  ): Promise<GateResult> {
    if (this.#pending.has(requestId)) {
      throw new AgentError({
        code: "conflict",
        message: `Permission already pending: ${requestId}`,
      });
    }
    return new Promise((resolve) => {
      this.#pending.set(requestId, {
        options,
        reason: details.reason,
        payload: details.payload,
        ts: details.ts,
        resolve,
      });
    });
  }

  decide(requestId: string, decision: PermissionDecision): PermissionOutcome {
    const pending = this.#take(requestId);
    const outcome = interactivePermissionOutcome(pending.options, decision);
    pending.resolve(outcome);
    return outcome;
  }

  cancelAll(): void {
    for (const pending of this.#pending.values()) {
      pending.resolve({ outcome: "dropped" });
    }
    this.#pending.clear();
  }

  /**
   * Cancel every open request because the turn was aborted. The session stays
   * live, so a stale decision can no longer reach the agent.
   */
  abortAll(): void {
    for (const pending of this.#pending.values()) {
      pending.resolve({ outcome: "aborted" });
    }
    this.#pending.clear();
  }

  #take(requestId: string): PendingPermission {
    const pending = this.#pending.get(requestId);
    if (pending === undefined) {
      throw new AgentError({
        code: "not_found",
        message: `Unknown permission request: ${requestId}`,
      });
    }
    this.#pending.delete(requestId);
    return pending;
  }
}

/**
 * Emits the permission event and, in interactive mode, the waiting status.
 * Disposal cancels the ACP request without marking the session running again.
 * An abort answers the agent as cancelled and leaves the session idle so no
 * client keeps offering a decision the agent will never apply.
 */
export async function respondToAcpPermission(args: {
  options: readonly AcpPermissionChoice[];
  approval: PermissionApproval;
  requestId: string;
  gate: PermissionGate;
  emit: (event: SessionScopedEvent) => void;
  reason: string;
  payload: unknown;
  now: number;
  policyGate?: ToolPolicyEvaluator;
  toolName?: string;
  toolKind?: string;
}): Promise<PermissionOutcome> {
  if (args.policyGate !== undefined) {
    const verdict = args.policyGate.evaluateToolCall({
      ...(args.toolName !== undefined ? { toolName: args.toolName } : {}),
      ...(args.toolKind !== undefined ? { toolKind: args.toolKind } : {}),
      title: args.reason,
    });
    if (!verdict.allowed) {
      args.emit({
        type: "error",
        code: "forbidden",
        message: verdict.reason,
        ts: args.now,
      });
      return rejectPermissionOutcome(args.options);
    }
  }
  const request: SessionScopedEvent = {
    type: "permission_request",
    requestId: args.requestId,
    reason: args.reason,
    payload: args.payload,
    ts: args.now,
  };
  if (args.approval === "automatic") {
    args.emit(request);
    return automaticPermissionOutcome(args.options);
  }

  const pending = args.gate.wait(args.requestId, args.options, {
    reason: args.reason,
    payload: args.payload,
    ts: args.now,
  });
  args.emit(request);
  args.emit({ type: "status", status: "waiting", ts: args.now });
  const result = await pending;
  if (result.outcome === "dropped") return { outcome: "cancelled" };
  if (result.outcome === "aborted") {
    args.emit({ type: "status", status: "idle", ts: Date.now() });
    return { outcome: "cancelled" };
  }
  args.emit({ type: "status", status: "running", ts: Date.now() });
  return result;
}
