import { randomBytes } from "node:crypto";

import { SupaplaneError, type CoordinationRpcName, type SessionRole } from "@echohello/protocol";

const TOKEN_BYTES = 32;

export interface CapabilityTokenGrant {
  readonly token: string;
  readonly sessionId: string;
  readonly projectId: string;
  readonly role: SessionRole;
  readonly coordinatorSessionId?: string;
  readonly issuedAt: number;
}

const COORDINATOR_RPCS = new Set<CoordinationRpcName>([
  "project.list",
  "worker.spawn",
  "worker.list",
  "worker.message",
  "worker.interrupt",
  "worker.stop",
  "worker.routeFeedback",
  "reviewer.spawn",
]);

const WORKER_AND_REVIEWER_RPCS = new Set<CoordinationRpcName>(["worker.report"]);

/** The only branch namespace a capability-token caller may create or reuse. */
export const WORKER_BRANCH_NAMESPACE = "worker/";

/**
 * True when `branch` lives strictly inside the daemon-owned `worker/` namespace.
 * Rejects traversal (`..`), empty segments, and option-looking names.
 */
export function isWorkerNamespaceBranch(branch: string): boolean {
  if (!branch.startsWith(WORKER_BRANCH_NAMESPACE)) return false;
  const rest = branch.slice(WORKER_BRANCH_NAMESPACE.length);
  if (rest.length === 0) return false;
  if (rest.startsWith("-") || rest.endsWith("/") || rest.startsWith("/")) return false;
  if (branch.includes("..") || branch.includes("//")) return false;
  return true;
}

/** Reject any requested branch outside the daemon-owned `worker/` namespace. */
export function assertWorkerNamespaceBranch(branch: string | undefined): void {
  if (branch === undefined) return;
  if (!isWorkerNamespaceBranch(branch)) {
    throw new SupaplaneError({
      code: "forbidden",
      message: `Capability-token callers may only spawn branches under ${WORKER_BRANCH_NAMESPACE}, not ${branch}`,
    });
  }
}

/** Capability-token callers may never pick a permission mode for spawned sessions. */
export function assertNoAgentChosenMode(
  grant: CapabilityTokenGrant | undefined,
  modeId: string | undefined,
): void {
  if (grant === undefined || modeId === undefined) return;
  throw new SupaplaneError({
    code: "forbidden",
    message:
      "Agents cannot choose a permission mode for the sessions they spawn; omit modeId to use the provider default",
  });
}

/**
 * Ephemeral in-memory capability token store.
 *
 * Each supervised session receives a unique `cap_<32B>` token bound to its
 * `{ sessionId, projectId, role }`. The daemon's master auth token is never
 * handed to child sessions, and every token is revoked on session stop or
 * daemon shutdown.
 */
export class CapabilityTokenStore {
  readonly #byToken = new Map<string, CapabilityTokenGrant>();
  readonly #tokenBySession = new Map<string, string>();

  issue(args: {
    sessionId: string;
    projectId: string;
    role: SessionRole;
    coordinatorSessionId?: string;
  }): CapabilityTokenGrant {
    this.revokeBySession(args.sessionId);
    const token = `cap_${randomBytes(TOKEN_BYTES).toString("base64url")}`;
    const grant: CapabilityTokenGrant = {
      token,
      sessionId: args.sessionId,
      projectId: args.projectId,
      role: args.role,
      ...(args.coordinatorSessionId !== undefined
        ? { coordinatorSessionId: args.coordinatorSessionId }
        : {}),
      issuedAt: Date.now(),
    };
    this.#byToken.set(token, grant);
    this.#tokenBySession.set(args.sessionId, token);
    return grant;
  }

  verify(token: string): CapabilityTokenGrant | undefined {
    if (!token.startsWith("cap_")) return undefined;
    return this.#byToken.get(token);
  }

  tokenForSession(sessionId: string): string | undefined {
    return this.#tokenBySession.get(sessionId);
  }

  revokeBySession(sessionId: string): void {
    const existing = this.#tokenBySession.get(sessionId);
    if (existing !== undefined) {
      this.#byToken.delete(existing);
      this.#tokenBySession.delete(sessionId);
    }
  }

  revokeAll(): void {
    this.#byToken.clear();
    this.#tokenBySession.clear();
  }

  get size(): number {
    return this.#byToken.size;
  }
}

/**
 * Assert that a capability-token caller is allowed to execute `rpc` with `args`.
 * Enforces strict role ACLs and session/project scoping.
 */
export function assertCapabilityAllowed(
  grant: CapabilityTokenGrant,
  rpc: CoordinationRpcName,
  args?: unknown,
): void {
  const record = typeof args === "object" && args !== null ? (args as Record<string, unknown>) : {};

  switch (grant.role) {
    case "coordinator": {
      if (!COORDINATOR_RPCS.has(rpc)) {
        throw new SupaplaneError({
          code: "forbidden",
          message: `Coordinator capability token cannot invoke ${rpc}`,
        });
      }
      if (typeof record.projectId === "string" && record.projectId !== grant.projectId) {
        throw new SupaplaneError({
          code: "forbidden",
          message: `Coordinator token is scoped to project ${grant.projectId}`,
        });
      }
      if (
        typeof record.coordinatorSessionId === "string" &&
        record.coordinatorSessionId !== grant.sessionId
      ) {
        throw new SupaplaneError({
          code: "forbidden",
          message: `Coordinator token is scoped to session ${grant.sessionId}`,
        });
      }
      return;
    }
    case "worker":
    case "reviewer": {
      if (!WORKER_AND_REVIEWER_RPCS.has(rpc)) {
        throw new SupaplaneError({
          code: "forbidden",
          message: `${grant.role} capability token cannot invoke ${rpc}`,
        });
      }
      if (typeof record.sessionId === "string" && record.sessionId !== grant.sessionId) {
        throw new SupaplaneError({
          code: "forbidden",
          message: `${grant.role} capability token can only report on its own session (${grant.sessionId})`,
        });
      }
      return;
    }
    case "standalone": {
      throw new SupaplaneError({
        code: "forbidden",
        message: `Standalone capability token cannot invoke ${rpc}`,
      });
    }
    default: {
      const unexpected: never = grant.role;
      return unexpected;
    }
  }
}

export function allowedRpcsForRole(role: SessionRole): readonly CoordinationRpcName[] {
  switch (role) {
    case "coordinator":
      return [...COORDINATOR_RPCS];
    case "worker":
    case "reviewer":
      return [...WORKER_AND_REVIEWER_RPCS];
    case "standalone":
      return [];
    default: {
      const unexpected: never = role;
      return unexpected;
    }
  }
}
