import {
  CONTEXT_READ_RPCS,
  CONTEXT_WRITE_RPCS,
  SupaplaneError,
  type ContextRpcName,
  type SessionRole,
} from "@echohello/protocol";

/** Minimal structural view of a `CapabilityTokenGrant`. */
export interface ContextCapabilityGrant {
  readonly sessionId: string;
  readonly projectId: string;
  readonly role: SessionRole;
}

const READ_RPCS = new Set<string>(CONTEXT_READ_RPCS);
const WRITE_RPCS = new Set<string>(CONTEXT_WRITE_RPCS);
const WRITE_ROLES = new Set<SessionRole>(["coordinator", "worker"]);
const READ_ROLES = new Set<SessionRole>(["coordinator", "worker", "reviewer"]);

function forbidden(message: string): never {
  throw new SupaplaneError({ code: "forbidden", message });
}

/**
 * Assert project and caller binding before the less-specific wire-args parse.
 * Writes must carry the granted session id; reads may carry it, but can never
 * impersonate another session. Missing or non-string project ids are denied.
 */
export function assertContextRpcAllowed(
  grant: ContextCapabilityGrant,
  rpc: ContextRpcName,
  args?: unknown,
): void {
  const record =
    typeof args === "object" && args !== null && !Array.isArray(args)
      ? (args as Record<string, unknown>)
      : null;
  if (record === null || typeof record.projectId !== "string") {
    throw new SupaplaneError({
      code: "bad_request",
      message: `Invalid ${rpc} arguments: exact projectId is required`,
    });
  }
  if (record.projectId !== grant.projectId) {
    forbidden(`Context capability token is scoped to project ${grant.projectId}`);
  }
  if (record.sessionId !== undefined && record.sessionId !== grant.sessionId) {
    forbidden(`Context capability token is scoped to session ${grant.sessionId}`);
  }
  if (WRITE_RPCS.has(rpc) && record.sessionId !== grant.sessionId) {
    forbidden(`${rpc} requires the capability token's sessionId`);
  }

  if (WRITE_RPCS.has(rpc)) {
    if (!WRITE_ROLES.has(grant.role))
      forbidden(`${grant.role} capability token cannot invoke ${rpc}`);
    return;
  }
  if (READ_RPCS.has(rpc)) {
    if (!READ_ROLES.has(grant.role))
      forbidden(`${grant.role} capability token cannot invoke ${rpc}`);
    return;
  }
  throw new SupaplaneError({ code: "not_found", message: `Unknown rpc: ${rpc}` });
}

/** Context RPCs a role may invoke, for capability-token allowlists. */
export function allowedContextRpcsForRole(role: SessionRole): readonly ContextRpcName[] {
  if (WRITE_ROLES.has(role)) return [...CONTEXT_READ_RPCS, ...CONTEXT_WRITE_RPCS];
  if (READ_ROLES.has(role)) return [...CONTEXT_READ_RPCS];
  return [];
}
