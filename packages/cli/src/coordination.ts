import {
  ReviewFindingSchema,
  SupaplaneError,
  WorkerVerificationSchema,
  type ProjectState,
  type ReviewFinding,
  type SessionState,
  type WorkerVerification,
} from "@echohello/protocol";

export const CAPABILITY_URL_ENV = "SUPAPLANE_COORDINATION_URL";
export const CAPABILITY_TOKEN_ENV = "SUPAPLANE_CAPABILITY_TOKEN";

export interface CapabilityEnv {
  url: string;
  token: string;
}

export interface ProjectFleetSummary {
  projectId: string;
  name: string;
  coordinatorSessionId: string | null;
  workers: number;
  reviewers: number;
}

function badRequest(message: string): SupaplaneError {
  return new SupaplaneError({ code: "bad_request", message });
}

function readRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
}

function readText(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/**
 * Resolve the capability-token RPC environment.
 *
 * Returns `null` only when neither variable is set, which keeps the master
 * token daemon client as the default path. A partially configured environment
 * throws instead of silently falling back to a privileged client.
 */
export function resolveCapabilityEnv(
  env: Record<string, string | undefined>,
): CapabilityEnv | null {
  const url = env[CAPABILITY_URL_ENV]?.trim();
  const token = env[CAPABILITY_TOKEN_ENV]?.trim();
  if (!url && !token) return null;
  if (!url || !token) {
    const missing = url ? CAPABILITY_TOKEN_ENV : CAPABILITY_URL_ENV;
    throw badRequest(
      `Capability RPC needs both ${CAPABILITY_URL_ENV} and ${CAPABILITY_TOKEN_ENV}; ${missing} is missing. Set both, or unset both to use the daemon client.`,
    );
  }
  return { url, token };
}

interface ShapeIssue {
  readonly path: readonly PropertyKey[];
  readonly message: string;
}

function parseJsonOption(flag: string, index: number, value: string): unknown {
  try {
    return JSON.parse(value);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw badRequest(`${flag} #${index + 1} is not valid JSON: ${reason}`);
  }
}

function shapeError(flag: string, index: number, issues: readonly ShapeIssue[]): SupaplaneError {
  const detail = issues
    .map((issue) => `${issue.path.join(".") || "value"}: ${issue.message}`)
    .join("; ");
  return badRequest(`${flag} #${index + 1} does not match the expected shape: ${detail}`);
}

/** Parse one repeatable `--finding <json>` value into a structured review finding. */
export function parseFindingOption(value: string, index = 0): ReviewFinding {
  const result = ReviewFindingSchema.safeParse(parseJsonOption("--finding", index, value));
  if (!result.success) throw shapeError("--finding", index, result.error.issues);
  return result.data;
}

/** Parse one repeatable `--verification <json>` value into a verification result. */
export function parseVerificationOption(value: string, index = 0): WorkerVerification {
  const result = WorkerVerificationSchema.safeParse(
    parseJsonOption("--verification", index, value),
  );
  if (!result.success) throw shapeError("--verification", index, result.error.issues);
  return result.data;
}

export function parseFindingOptions(values: readonly string[]): ReviewFinding[] {
  return values.map((value, index) => parseFindingOption(value, index));
}

export function parseVerificationOptions(values: readonly string[]): WorkerVerification[] {
  return values.map((value, index) => parseVerificationOption(value, index));
}

/** Human-readable line for a `worker.spawn` result, from the client or capability RPC. */
export function formatSpawnResult(result: unknown): string {
  const session = readRecord(readRecord(result)?.session);
  const workspace = readRecord(readRecord(result)?.workspace);
  const ownership = readRecord(session?.ownership);
  return [
    readText(session?.sessionId) ?? "-",
    readText(session?.providerId) ?? "-",
    readText(ownership?.branch) ?? "-",
    readText(workspace?.cwd) ?? "-",
  ].join("\t");
}

/** Human-readable line for a `worker.report` result, from the client or capability RPC. */
export function formatReportResult(result: unknown): string {
  const report = readRecord(readRecord(result)?.report);
  return [
    readText(report?.reportId) ?? "-",
    readText(report?.kind) ?? "-",
    readText(report?.summary) ?? "-",
  ].join("\t");
}

/** Human-readable line for a `worker.routeFeedback` result. */
export function formatRouteFeedbackResult(result: unknown): string {
  const record = readRecord(result);
  const session = readRecord(record?.session);
  return [
    readText(session?.sessionId) ?? "-",
    readText(record?.delivered) ?? "-",
    `resumed=${record?.resumed === true}`,
  ].join("\t");
}

/** Count the workers and reviewers a project supervises, separately. */
export function summarizeProjectFleet(
  project: ProjectState,
  sessions: readonly SessionState[],
): ProjectFleetSummary {
  const children = sessions.filter((session) => session.projectId === project.projectId);
  return {
    projectId: project.projectId,
    name: project.name,
    coordinatorSessionId: project.coordinatorSessionId ?? null,
    workers: children.filter((session) => session.role === "worker").length,
    reviewers: children.filter((session) => session.role === "reviewer").length,
  };
}

/** Human-readable project status line reporting workers and reviewers separately. */
export function formatProjectFleetLine(summary: ProjectFleetSummary): string {
  return `${summary.projectId}\t${summary.name}\tcoordinator=${summary.coordinatorSessionId ?? "-"}\tworkers=${summary.workers}\treviewers=${summary.reviewers}`;
}
