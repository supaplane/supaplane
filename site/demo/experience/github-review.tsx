import { lazy, Suspense, useState, type ReactElement } from "react";
import { reviewSessionId, routeLabelChange } from "../route-label-review.js";
import { showSampleSession, appendSampleLines } from "../use-sample-workbench.js";
const DiffView = lazy(async () => {
  const view = await import("../../../packages/web/src/components/DiffView.js");
  return { default: view.DiffView };
});

const checkDuration = 1600;
const checkLabels = { ready: "Queued", running: "Running", passed: "✓ Passed" };
export function GitHubReview(): ReactElement {
  const [stage, setStage] = useState<"ready" | "running" | "passed">("ready");
  const [showDiff, setShowDiff] = useState(false);
  const [comment, setComment] = useState("");
  function checks(): void {
    if (stage === "running") return;
    showSampleSession(reviewSessionId);
    setStage("running");
    appendSampleLines(reviewSessionId, [
      {
        kind: "message",
        text: "**GitHub · Atlas #42** · Sample typecheck and route tests are running.",
      },
    ]);
    setTimeout(() => {
      setStage("passed");
      appendSampleLines(reviewSessionId, [
        {
          kind: "message",
          text: "**GitHub · Atlas #42** · 2/2 sample checks passed: typecheck and route tests.",
        },
      ]);
    }, checkDuration);
  }
  const checkList = (
    <div className="check-list" aria-live="polite">
      {["Typecheck", "Route tests"].map((name) => (
        <div key={name}>
          {name}
          <strong>{checkLabels[stage]}</strong>
        </div>
      ))}
    </div>
  );
  return (
    <>
      <p className="tour-eyebrow">GitHub / sample pull request</p>
      <h2>Atlas #42</h2>
      <p>Show destination names on the departures board.</p>
      <code>route-labels → main</code>
      <button type="button" aria-expanded={showDiff} onClick={() => setShowDiff(!showDiff)}>
        Files changed · 1
      </button>
      {showDiff && (
        <Suspense fallback={<p role="status">Loading diff…</p>}>
          <DiffView
            name={routeLabelChange.path}
            before={routeLabelChange.before}
            after={routeLabelChange.after}
            layout="unified"
            className="tour-pr-diff"
          />
        </Suspense>
      )}
      {checkList}
      <button type="button" data-guide="checks" disabled={stage === "running"} onClick={checks}>
        Run sample checks
      </button>
      <label>
        Review comment
        <textarea
          value={comment}
          onChange={(event) => setComment(event.target.value)}
          placeholder="Leave a review on the sample PR"
        />
      </label>
      <button
        type="button"
        className="tour-primary"
        disabled={!comment.trim()}
        onClick={() => {
          showSampleSession(reviewSessionId);
          appendSampleLines(reviewSessionId, [
            { kind: "user", text: `Review on Atlas #42: ${comment.trim()}` },
          ]);
          setComment("");
        }}
      >
        Send review to chat
      </button>
    </>
  );
}
