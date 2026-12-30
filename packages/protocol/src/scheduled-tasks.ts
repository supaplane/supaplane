import { z } from "zod";

const target = z.object({
  sessionId: z.string().min(1),
  workspaceId: z.string().min(1),
  cwd: z.string().min(1),
  providerId: z.string().min(1),
  resumeAfterRestart: z.boolean().optional(),
});
const definition = target.extend({
  name: z.string().trim().min(1).max(100),
  prompt: z.string().trim().min(1).max(8000),
  minutes: z.number().int().min(1).max(10080),
});
const id = z.string().uuid();
export const TaskRequestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list") }),
  definition.extend({ action: z.literal("create"), consent: z.literal(true) }),
  target.extend({ action: z.literal("resume"), id, consent: z.literal(true) }),
  z.object({ action: z.literal("pause"), id }),
  z.object({ action: z.literal("delete"), id }),
]);
export type TaskRequest = z.infer<typeof TaskRequestSchema>;
export const ScheduledTaskSchema = definition.extend({
  id,
  gitRef: z.string().min(1).nullable().optional(),
  restartTarget: z
    .object({
      upstreamId: z.string().regex(/^[a-zA-Z0-9_-]{1,256}$/),
      fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .optional(),
  nextRun: z.number().int().nullable(),
  last: z
    .object({
      at: z.number().int(),
      outcome: z.enum([
        "Running",
        "Finished",
        "Result unknown",
        "Session error",
        "Git ref changed",
        "Git unavailable",
        "Failed",
        "Skipped · busy",
        "Skipped · asleep",
        "Target unavailable",
        "Interrupted",
        "Resume failed",
      ]),
    })
    .nullable(),
});
export type ScheduledTask = z.infer<typeof ScheduledTaskSchema>;
