import { describe, it, expect } from "vitest";
import { AppFrameToolSchema, AppToolSchema, McpAppSchema } from "./mcp-app.js";

describe("MCP Apps SDK compatibility", () => {
  it("accepts progressToken from the frame and strips transport metadata before dispatch", () => {
    const input = { name: "get-time", arguments: {}, _meta: { progressToken: 1 } };
    expect(AppFrameToolSchema.parse(input)).toEqual({ name: "get-time", arguments: {} });
    expect(AppToolSchema.safeParse(input).success).toBe(false);
    expect(AppFrameToolSchema.safeParse({ ...input, server: "another" }).success).toBe(false);
    expect(
      AppFrameToolSchema.safeParse({ ...input, _meta: { progressToken: 1, sessionId: "other" } })
        .success,
    ).toBe(false);
  });
  it("fits a bundled SDK app and bounds the serialised snapshot", () => {
    const value = {
      server: "clock",
      entry: "get-time",
      actions: [],
      arguments: {},
      uri: "ui://get-time/mcp-app.html",
      id: crypto.randomUUID(),
      html: "x".repeat(252382),
      result: { content: [] },
    };
    expect(McpAppSchema.safeParse(value).success).toBe(true);
    expect(McpAppSchema.safeParse({ ...value, html: "x".repeat(524289) }).success).toBe(false);
    expect(McpAppSchema.safeParse({ ...value, html: "界".repeat(252382) }).success).toBe(false);
  });
});
