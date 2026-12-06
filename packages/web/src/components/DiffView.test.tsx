import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DiffView } from "./DiffView.js";

describe("DiffView", () => {
  it("renders the library React adapter for a changed tool result", () => {
    const html = renderToStaticMarkup(
      <DiffView
        name="value.ts"
        before="export const value = 1;\n"
        after="export const value = 2;\n"
      />,
    );
    expect(html).toContain("<diffs-container");
  });

  it("keeps the identical-file empty state", () => {
    const html = renderToStaticMarkup(
      <DiffView name="value.ts" before="unchanged\n" after="unchanged\n" />,
    );
    expect(html).toContain("both sides are identical");
    expect(html).not.toContain("<diffs-container");
  });
});
