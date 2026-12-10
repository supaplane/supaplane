import { useState, type ReactElement } from "react";
import { captureChange } from "./capture-change.js";
const file = "src/departures.ts";
const destinationIndex = 3;
const initialFile = [
  "export const board = {",
  '  title: "Departures",',
  '  origin: "Lisbon",',
  '  destination: "Oslo",',
  '  code: "OSL",',
  "};",
];

export function LineReview(): ReactElement {
  const [lines, setLines] = useState(initialFile);
  const [edits, setEdits] = useState<Record<number, string>>({});
  const selected = Object.keys(edits).map(Number);
  const changed = selected.filter((index) => edits[index] !== lines[index]);
  function toggle(index: number): void {
    if (Object.hasOwn(edits, index)) {
      setEdits(Object.fromEntries(Object.entries(edits).filter(([key]) => Number(key) !== index)));
    } else {
      setEdits({ ...edits, [index]: lines[index] ?? "" });
    }
  }
  function submit(): void {
    const updated = lines.map((text, index) => edits[index] ?? text);
    captureChange(`Apply my changes on ${changed.map((index) => `L${index + 1}`).join(", ")}.`, {
      path: file,
      before: lines.join("\n"),
      after: updated.join("\n"),
    });
    setLines(updated);
    setEdits({});
  }
  const linePicker = (
    <div className="line-picker">
      <div>{file}</div>
      {lines.map((line, index) => (
        <button
          type="button"
          key={initialFile[index]}
          aria-label={`Select line ${index + 1}`}
          aria-pressed={Object.hasOwn(edits, index)}
          onClick={() => toggle(index)}
        >
          <span>{index + 1}</span>
          <code>{line}</code>
        </button>
      ))}
    </div>
  );
  return (
    <>
      <h2>Review selected lines</h2>
      <p>Select one or more lines, edit them and send the patch to Atlas.</p>
      {linePicker}
      {selected.map((index) => (
        <label key={index}>
          Line {index + 1}
          <input
            value={edits[index]}
            onChange={(event) => setEdits({ ...edits, [index]: event.target.value })}
          />
        </label>
      ))}
      {selected.includes(destinationIndex) &&
        edits[destinationIndex] === initialFile[destinationIndex] && (
          <button
            type="button"
            data-guide="example-patch"
            onClick={() =>
              setEdits({ ...edits, [destinationIndex]: '  destination: "Oslo (OSL)",' })
            }
          >
            Include OSL on line 4
          </button>
        )}
      <button
        type="button"
        data-guide="send-patch"
        className="tour-primary"
        disabled={!changed.length}
        onClick={submit}
      >
        Send changes to chat
      </button>
    </>
  );
}
