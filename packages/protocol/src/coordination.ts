import { z } from "zod";

/** Maximum UTF-8 byte length for a compact worker report summary. */
export const WORKER_REPORT_SUMMARY_MAX_BYTES = 1024;

/** Maximum character length for optional worker report details. */
export const WORKER_REPORT_DETAILS_MAX_CHARS = 4096;

/** Explicit cross-session role, orthogonal to in-session `providerActivity`. */
export const SessionRoleSchema = z.enum(["standalone", "coordinator", "worker", "reviewer"]);
export type SessionRole = z.infer<typeof SessionRoleSchema>;

/** Tool/filesystem execution mode enforced by daemon guardrails. */
export const ExecutionModeSchema = z.enum(["coordination_only", "read_only", "read_write"]);
export type ExecutionMode = z.infer<typeof ExecutionModeSchema>;

/** Policy governing what a session is permitted to do. */
export const SessionPolicySchema = z.object({
  executionMode: ExecutionModeSchema,
  allowFileEdits: z.boolean(),
  allowShell: z.boolean(),
  allowDelegation: z.boolean(),
  maxConcurrentWorkers: z.number().int().positive().optional(),
  allowedProviders: z.array(z.string().min(1)).optional(),
});
export type SessionPolicy = z.infer<typeof SessionPolicySchema>;

/** Branch, worktree, and PR ownership metadata for a worker or reviewer session. */
export const SessionOwnershipSchema = z.object({
  taskId: z.string().min(1).optional(),
  branch: z.string().min(1),
  baseRef: z.string().min(1),
  worktreePath: z.string().min(1),
  prNumber: z.number().int().positive().optional(),
  prUrl: z.string().url().optional(),
  lastCommit: z.string().min(1).optional(),
});
export type SessionOwnership = z.infer<typeof SessionOwnershipSchema>;

/** Severity of a structured code-review finding. */
export const ReviewFindingSeveritySchema = z.enum(["blocker", "warning", "suggestion"]);
export type ReviewFindingSeverity = z.infer<typeof ReviewFindingSeveritySchema>;

/** Structured review finding emitted by a read-only reviewer session. */
export const ReviewFindingSchema = z.object({
  severity: ReviewFindingSeveritySchema,
  title: z.string().trim().min(1).max(200),
  file: z.string().trim().min(1).max(512).optional(),
  line: z.number().int().positive().optional(),
  details: z.string().trim().min(1).max(1024),
});
export type ReviewFinding = z.infer<typeof ReviewFindingSchema>;

/** Verification step outcome included in a worker report. */
export const WorkerVerificationSchema = z.object({
  command: z.string().trim().min(1).max(512),
  ok: z.boolean(),
  summary: z.string().trim().max(512).optional(),
});
export type WorkerVerification = z.infer<typeof WorkerVerificationSchema>;

/** Lifecycle checkpoint kind for structured worker reports. */
export const WorkerReportKindSchema = z.enum(["checkpoint", "blocked", "done"]);
export type WorkerReportKind = z.infer<typeof WorkerReportKindSchema>;

const CompactReportSummarySchema = z
  .string()
  .trim()
  .min(1)
  .refine(
    (value) => new TextEncoder().encode(value).length <= WORKER_REPORT_SUMMARY_MAX_BYTES,
    `Summary must be at most ${WORKER_REPORT_SUMMARY_MAX_BYTES} bytes`,
  );

/** Compact structured report submitted by a worker or reviewer to its coordinator. */
export const WorkerReportSchema = z.object({
  reportId: z.string().min(1),
  sessionId: z.string().min(1),
  projectId: z.string().min(1),
  coordinatorSessionId: z.string().min(1).optional(),
  kind: WorkerReportKindSchema,
  summary: CompactReportSummarySchema,
  details: z.string().max(WORKER_REPORT_DETAILS_MAX_CHARS).optional(),
  commits: z.array(z.string().min(1)).max(64).default([]),
  changedFiles: z.array(z.string().min(1)).max(256).default([]),
  findings: z.array(ReviewFindingSchema).max(64).default([]),
  verification: z.array(WorkerVerificationSchema).max(32).default([]),
  createdAt: z.number().int(),
});
export type WorkerReport = z.infer<typeof WorkerReportSchema>;

/** Persistent project identity grouping a root checkout, managed worktrees, and coordinator. */
export const ProjectStateSchema = z.object({
  projectId: z.string().min(1),
  name: z.string().min(1),
  rootCwd: z.string().min(1),
  gitCommonDir: z.string().min(1).optional(),
  coordinatorSessionId: z.string().min(1).nullable().optional(),
  contextRevision: z.number().int().nonnegative().default(0),
  updatedAt: z.number().int(),
});
export type ProjectState = z.infer<typeof ProjectStateSchema>;

/** Supported coordination RPC method names. */
export const COORDINATION_RPCS = [
  "project.list",
  "coordinator.ensure",
  "worker.spawn",
  "worker.list",
  "worker.message",
  "worker.interrupt",
  "worker.stop",
  "worker.report",
  "worker.routeFeedback",
  "reviewer.spawn",
] as const;
export type CoordinationRpcName = (typeof COORDINATION_RPCS)[number];

export const ProjectListArgsSchema = z.object({}).optional();
export type ProjectListArgs = z.infer<typeof ProjectListArgsSchema>;

export const CoordinatorEnsureArgsSchema = z
  .object({
    projectId: z.string().min(1).optional(),
    rootCwd: z.string().min(1).optional(),
    providerId: z.string().min(1),
    modelId: z.string().min(1).optional(),
    modeId: z.string().min(1).optional(),
    title: z.string().trim().min(1).max(200).optional(),
    initialPrompt: z.string().min(1).optional(),
    maxConcurrentWorkers: z.number().int().positive().optional(),
    allowedProviders: z.array(z.string().min(1)).optional(),
  })
  .refine(
    (value) => value.projectId !== undefined || value.rootCwd !== undefined,
    "Either projectId or rootCwd is required",
  );
export type CoordinatorEnsureArgs = z.infer<typeof CoordinatorEnsureArgsSchema>;

export const WorkerSpawnArgsSchema = z
  .object({
    projectId: z.string().min(1).optional(),
    coordinatorSessionId: z.string().min(1).optional(),
    providerId: z.string().min(1),
    modelId: z.string().min(1).optional(),
    modeId: z.string().min(1).optional(),
    taskId: z.string().min(1).optional(),
    title: z.string().trim().min(1).max(200).optional(),
    branch: z.string().min(1).optional(),
    baseRef: z.string().min(1).optional(),
    worktreeSlug: z.string().min(1).optional(),
    prompt: z.string().min(1).optional(),
  })
  .refine(
    (value) => value.projectId !== undefined || value.coordinatorSessionId !== undefined,
    "Either projectId or coordinatorSessionId is required",
  );
export type WorkerSpawnArgs = z.infer<typeof WorkerSpawnArgsSchema>;

export const WorkerListArgsSchema = z.object({
  projectId: z.string().min(1).optional(),
  coordinatorSessionId: z.string().min(1).optional(),
  role: SessionRoleSchema.optional(),
});
export type WorkerListArgs = z.infer<typeof WorkerListArgsSchema>;

export const WorkerDeliveryModeSchema = z.enum(["auto", "send", "steer"]);
export type WorkerDeliveryMode = z.infer<typeof WorkerDeliveryModeSchema>;

export const WorkerMessageArgsSchema = z.object({
  sessionId: z.string().min(1),
  prompt: z.string().trim().min(1),
  mode: WorkerDeliveryModeSchema.default("auto"),
  attachments: z.array(z.unknown()).default([]),
});
export type WorkerMessageArgs = z.infer<typeof WorkerMessageArgsSchema>;

export const WorkerInterruptArgsSchema = z.object({
  sessionId: z.string().min(1),
});
export type WorkerInterruptArgs = z.infer<typeof WorkerInterruptArgsSchema>;

export const WorkerStopArgsSchema = z.object({
  sessionId: z.string().min(1),
  removeWorktree: z.boolean().default(false),
  deleteBranch: z.boolean().default(false),
});
export type WorkerStopArgs = z.infer<typeof WorkerStopArgsSchema>;

export const WorkerReportArgsSchema = z.object({
  sessionId: z.string().min(1).optional(),
  kind: WorkerReportKindSchema,
  summary: CompactReportSummarySchema,
  details: z.string().max(WORKER_REPORT_DETAILS_MAX_CHARS).optional(),
  commits: z.array(z.string().min(1)).max(64).default([]),
  changedFiles: z.array(z.string().min(1)).max(256).default([]),
  findings: z.array(ReviewFindingSchema).max(64).default([]),
  verification: z.array(WorkerVerificationSchema).max(32).default([]),
});
export type WorkerReportArgs = z.infer<typeof WorkerReportArgsSchema>;

export const WorkerRouteFeedbackArgsSchema = z
  .object({
    sessionId: z.string().min(1),
    feedback: z.string().trim().min(1).optional(),
    findings: z.array(ReviewFindingSchema).max(64).default([]),
    verification: z.array(WorkerVerificationSchema).max(32).default([]),
    sourceSessionId: z.string().min(1).optional(),
    mode: WorkerDeliveryModeSchema.default("auto"),
  })
  .refine(
    (value) =>
      (value.feedback !== undefined && value.feedback.length > 0) ||
      value.findings.length > 0 ||
      value.verification.length > 0,
    "Feedback requires feedback text, findings, or verification entries",
  );
export type WorkerRouteFeedbackArgs = z.infer<typeof WorkerRouteFeedbackArgsSchema>;

export const ReviewerSpawnArgsSchema = z.object({
  projectId: z.string().min(1).optional(),
  coordinatorSessionId: z.string().min(1).optional(),
  targetSessionId: z.string().min(1),
  providerId: z.string().min(1),
  modelId: z.string().min(1).optional(),
  modeId: z.string().min(1).optional(),
  title: z.string().trim().min(1).max(200).optional(),
  prompt: z.string().min(1).optional(),
  commitRef: z.string().min(1).optional(),
});
export type ReviewerSpawnArgs = z.infer<typeof ReviewerSpawnArgsSchema>;

/** Default execution policy enforced for each session role. */
export function defaultPolicyForRole(role: SessionRole): SessionPolicy {
  switch (role) {
    case "coordinator":
      return {
        executionMode: "coordination_only",
        allowFileEdits: false,
        allowShell: false,
        allowDelegation: true,
      };
    case "reviewer":
      return {
        executionMode: "read_only",
        allowFileEdits: false,
        allowShell: false,
        allowDelegation: false,
      };
    case "worker":
    case "standalone":
      return {
        executionMode: "read_write",
        allowFileEdits: true,
        allowShell: true,
        allowDelegation: false,
      };
    default: {
      const unexpected: never = role;
      return unexpected;
    }
  }
}
