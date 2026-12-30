import { z } from "zod";

export const TranscriptSearchArgsSchema = z
  .object({
    query: z.string().trim().min(1).max(256),
    limit: z.number().int().min(1).max(16).default(16),
  })
  .strict();

export const TranscriptHitSchema = z
  .object({
    id: z.string().min(1).max(64),
    sessionId: z.string().min(1).max(256),
    role: z.enum(["user", "assistant"]),
    text: z.string().min(1).max(8192),
    ts: z.number().int(),
  })
  .strict();
export type TranscriptHit = z.infer<typeof TranscriptHitSchema>;

export const TranscriptSearchResultSchema = z.object({
  hits: z.array(TranscriptHitSchema).max(16),
});
export type TranscriptSearchResult = z.infer<typeof TranscriptSearchResultSchema>;
