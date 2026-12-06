import { Component, lazy, Suspense, useState, type ReactNode } from "react";
import { z } from "zod";
import type { TranscriptEntry } from "../state/workbench.js";
import { FoldIcon } from "./fold-icon.js";

const ToolDiffSchema = z.object({
  output: z.object({ path: z.string(), before: z.string(), after: z.string() }),
});
const LazyDiffView = lazy(async () => {
  const module = await import("./DiffView.js");
  return { default: module.DiffView };
});

class DiffBoundary extends Component<{ children: ReactNode; output: string }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    return this.state.failed ? (
      <>
        <p role="status">The diff preview is unavailable. The tool output is shown below.</p>
        <pre>{this.props.output}</pre>
      </>
    ) : (
      this.props.children
    );
  }
}

export function ToolEntry({ entry }: { entry: TranscriptEntry }) {
  const [open, setOpen] = useState(false);
  const diff = open && entry.kind === "tool" ? ToolDiffSchema.safeParse(entry.detail) : null;
  const output = open
    ? typeof entry.detail === "string"
      ? entry.detail
      : (JSON.stringify(entry.detail, null, 2) ?? "")
    : "";

  return (
    <details className="tool-entry" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        <FoldIcon name="changes" />
        <span>{entry.text}</span>
      </summary>
      {open &&
        (diff?.success ? (
          <DiffBoundary output={output}>
            <Suspense fallback={<p role="status">Loading diff…</p>}>
              <div className="tool-diff">
                <LazyDiffView
                  name={diff.data.output.path}
                  before={diff.data.output.before}
                  after={diff.data.output.after}
                />
              </div>
            </Suspense>
          </DiffBoundary>
        ) : (
          <pre>{output}</pre>
        ))}
    </details>
  );
}
