import { z } from "zod";

const name = z.string().regex(/^[A-Za-z0-9_.-]{1,100}$/);
const args = z.record(z.unknown()).refine((value) => JSON.stringify(value).length <= 8192);
export const AppOpenSchema = z.object({ server: name, arguments: args }).strict();
export type AppOpen = z.infer<typeof AppOpenSchema>;
export const AppToolSchema = z.object({ name, arguments: args.default({}) }).strict();
// SDK progress tokens belong to the iframe transport, never the server call.
export const AppFrameToolSchema = AppToolSchema.extend({
  _meta: z
    .object({ progressToken: z.union([z.number(), z.string().max(128)]) })
    .strict()
    .optional(),
}).transform(({ name: toolName, arguments: input }) => ({ name: toolName, arguments: input }));
export type AppTool = z.infer<typeof AppToolSchema>;
export const AppIdentitySchema = z
  .object({ sessionId: z.string().min(1), appId: z.string().uuid() })
  .strict();
export const AppCallSchema = AppIdentitySchema.extend({ tool: AppToolSchema });
export type AppCall = z.infer<typeof AppCallSchema>;
export const AppStatusSchema = z.object({ connected: z.boolean() });
export const AppResultSchema = z
  .object({
    content: z.array(z.unknown()),
    structuredContent: z.record(z.unknown()).optional(),
    _meta: z.record(z.unknown()).optional(),
    isError: z.boolean().optional(),
  })
  .refine((value) => JSON.stringify(value).length <= 32768);
export type AppResult = z.infer<typeof AppResultSchema>;
export const McpAppSchema = AppOpenSchema.extend({
  id: z.string().uuid(),
  entry: name,
  actions: z.array(name).max(32),
  uri: z.string().startsWith("ui://").max(512),
  html: z.string().min(1).max(524288),
  result: AppResultSchema,
}).refine((value) => new TextEncoder().encode(JSON.stringify(value)).length <= 614400);
export type McpApp = z.infer<typeof McpAppSchema>;
