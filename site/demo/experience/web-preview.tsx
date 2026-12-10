import { useState, type ReactElement } from "react";
import { captureChange } from "./capture-change.js";
export function WebPreview(): ReactElement {
  const [saved, setSaved] = useState({ title: "Departures", label: "Oslo" });
  const [draft, setDraft] = useState(saved);
  function send(): void {
    captureChange("Apply these edits from the web preview.", {
      path: "preview/board.json",
      before: JSON.stringify(saved, null, 2),
      after: JSON.stringify(draft, null, 2),
    });
    setSaved(draft);
  }
  const browserPreview = (
    <figure className="mini-browser">
      <figcaption>atlas.test / departures</figcaption>
      <h3>{draft.title}</h3>
      <div>
        <span>LIS → OSL</span>
        <strong>{draft.label}</strong>
      </div>
    </figure>
  );
  return (
    <>
      <h2>Edit a web preview</h2>
      <p>Change the board in this browser preview, then attach the changes to the review chat.</p>
      {browserPreview}
      <button
        type="button"
        data-guide="preview-label"
        onClick={() => setDraft({ ...draft, label: "Oslo (OSL)" })}
      >
        Include airport code
      </button>
      <label>
        Board title
        <input
          value={draft.title}
          onChange={(event) => setDraft({ ...draft, title: event.target.value })}
        />
      </label>
      <label>
        Destination label
        <input
          value={draft.label}
          onChange={(event) => setDraft({ ...draft, label: event.target.value })}
        />
      </label>
      <button
        type="button"
        className="tour-primary"
        data-guide="send-preview"
        disabled={draft.title === saved.title && draft.label === saved.label}
        onClick={send}
      >
        Send preview to chat
      </button>
    </>
  );
}
