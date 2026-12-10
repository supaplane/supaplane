import { useState, type ReactElement } from "react";
import { reviewSessionId } from "../route-label-review.js";
import { appendSampleLines, showSampleSession } from "../use-sample-workbench.js";

export function Plugins(): ReactElement {
  const [completed, setCompleted] = useState(false);
  function run(): void {
    showSampleSession(reviewSessionId);
    appendSampleLines(reviewSessionId, [
      { kind: "user", text: "Check the departure board for missing airport codes." },
      {
        kind: "tool",
        text: "Run route audit",
        detail: { source: "Atlas plugin preview", rows: 2, missing: ["Oslo"] },
      },
      {
        kind: "message",
        text: "The route audit flagged **Oslo**. Ask for the airport code to be added to its departure label.",
      },
    ]);
    setCompleted(true);
  }
  return (
    <>
      <p className="tour-eyebrow">Plugins / concept preview</p>
      <h2>Route audit</h2>
      <p>Check the sample departures board for labels missing their airport code.</p>
      <div className="sample-log">
        <code>atlas / departures</code>
        <p>{"LIS → HND　Tokyo (HND)\nLIS → OSL　Oslo"}</p>
      </div>
      <button type="button" className="tour-primary" data-guide="audit" onClick={run}>
        Run sample audit
      </button>
      {completed && <p role="status">One label flagged. The report is in the review chat.</p>}
      <small>Plugin support is planned. This example runs in the page.</small>
    </>
  );
}
