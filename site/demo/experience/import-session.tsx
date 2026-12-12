import { useState, type ReactElement } from "react";
import { importSampleSession, useSampleState } from "../use-sample-workbench.js";

const sources = [
  {
    source: "Claude Code",
    id: "import-claude",
    title: "Trace the Oslo label",
    question: "Where does the Oslo board label get its airport code?",
    reply:
      "The Oslo entry in routes.json contains OSL. Keep that code when formatting the destination.",
  },
  {
    source: "OpenCode",
    id: "import-opencode",
    title: "Check the Tokyo route",
    question: "Which Tokyo airport is on the departures board?",
    reply: "The sample route from Lisbon lands at Tokyo Haneda (HND).",
  },
  {
    source: "Multi-agent workbench",
    id: "import-workbench",
    title: "Hand over the departures board",
    question: "What did the two agents find before handoff?",
    reply:
      "The implementation agent traced the labels to routes.json. The review agent checked both airport codes, OSL and HND.",
  },
] as const;

export function ImportSession(): ReactElement {
  const [selected, setSelected] = useState<string>(sources[0].id);
  const item = sources.find((entry) => entry.id === selected) ?? sources[0];
  const imported = useSampleState().sessions.some((session) => session.sessionId === item.id);
  return (
    <>
      <p className="tour-eyebrow">Session import / concept preview</p>
      <h2>Bring a conversation into Atlas</h2>
      <p>Choose a sample and read the exchange before importing a copy.</p>
      <label htmlFor="import-source">Import source</label>
      <select
        id="import-source"
        value={selected}
        onChange={(event) => setSelected(event.target.value)}
      >
        {sources.map(({ id, source }) => (
          <option key={id} value={id}>
            {source}
          </option>
        ))}
      </select>
      <div className="sample-log">
        <h3>{item.title}</h3>
        <strong>You</strong>
        <p>{item.question}</p>
        <strong>{item.source}</strong>
        <p>{item.reply}</p>
      </div>
      <button
        type="button"
        className="tour-primary"
        data-guide="import-copy"
        onClick={() => importSampleSession(item)}
      >
        {imported ? "Open imported session" : "Import into Atlas"}
      </button>
      <p role="status">
        {imported ? "Copied to Atlas. You can also open this conversation in the iPhone demo." : ""}
      </p>
      <small>Offline examples. The multi-agent workbench is an illustrative source.</small>
    </>
  );
}
