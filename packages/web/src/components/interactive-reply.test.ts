import { it, expect } from "vitest";
import { HtmlRenderSchema } from "@echohello/protocol";
import { visualDocument } from "./interactive-reply.js";
it("keeps markup inside the scripts-only inner frame", () => {
  const source = visualDocument('<button title="Run">Go</button>');
  expect(source).toContain('sandbox="allow-scripts"');
  expect(source).toContain("connect-src 'none'");
  expect(source).not.toContain("<button");
  expect(source).toContain("&lt;button title=&quot;Run&quot;");
});
it("bounds height and UTF-8 payload", () => {
  const visual = { title: "Cost", fallback: "42", html: "42" };
  expect(HtmlRenderSchema.safeParse({ ...visual, height: 2001 }).success).toBe(false);
  expect(HtmlRenderSchema.safeParse({ ...visual, html: "🚀".repeat(17000) }).success).toBe(false);
});
