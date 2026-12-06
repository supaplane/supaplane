import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ToolEntry } from "./tool-entry.js";

describe("ToolEntry", () => {
  it("renders only the summary while a structured diff is closed", () => {
    const html = renderToStaticMarkup(
      <ToolEntry
        entry={{
          id: "tool-1",
          kind: "tool",
          text: "Update value.ts",
          ts: 1,
          detail: {
            output: { path: "value.ts", before: "BEFORE_CONTENT", after: "AFTER_CONTENT" },
          },
        }}
      />,
    );
    expect(html).toContain("Update value.ts");
    expect(html).not.toContain("<diffs-container");
    expect(html).not.toContain("BEFORE_CONTENT");
    expect(html).not.toContain("AFTER_CONTENT");
    expect(html).not.toContain("Loading diff");
  });

  it("defers plain tool output until expansion as well", () => {
    const html = renderToStaticMarkup(
      <ToolEntry
        entry={{ id: "tool-2", kind: "tool", text: "Inspect output", ts: 2, detail: "RAW_OUTPUT" }}
      />,
    );
    expect(html).toContain("Inspect output");
    expect(html).not.toContain("RAW_OUTPUT");
  });
});
