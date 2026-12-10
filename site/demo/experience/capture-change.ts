import { showSampleSession, appendSampleLines } from "../use-sample-workbench.js";
import { reviewSessionId } from "../route-label-review.js";
export function captureChange(
  prompt: string,
  output: { path: string; before: string; after: string },
): void {
  const { path } = output;
  showSampleSession(reviewSessionId);
  appendSampleLines(reviewSessionId, [
    { kind: "user", text: prompt },
    {
      kind: "tool",
      toolCallId: crypto.randomUUID(),
      text: `Edit ${path}`,
      detail: { output },
    },
    { kind: "message", text: `Updated \`${path}\`. Expand the edit to inspect the diff.` },
  ]);
}
