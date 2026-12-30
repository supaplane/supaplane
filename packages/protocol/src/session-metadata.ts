import { z } from "zod";

const sessionId = z
  .string()
  .min(1)
  .refine((id) => !Object.hasOwn(Object.prototype, id));
const version = z.number().int().safe().nonnegative();
const reads = z.record(sessionId, version);
const archives = z.record(sessionId, z.object({ version, hidden: z.boolean() }).strict());

export const SessionMetadataSchema = z.object({ reads, archives }).strict();
export type SessionMetadata = z.infer<typeof SessionMetadataSchema>;

// An empty request fetches the snapshot. Legacy imports never override an
// explicit archive or restore for the same session version.
export const SessionMetadataRequestSchema = z
  .object({
    reads: reads.optional(),
    archives: archives.optional(),
    legacy: z.record(sessionId, version).optional(),
  })
  .strict();
export type SessionMetadataRequest = z.infer<typeof SessionMetadataRequestSchema>;
