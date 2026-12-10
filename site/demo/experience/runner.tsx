import { useState, type ReactElement } from "react";
import {
  handOff,
  runAssignments,
  showSampleSession,
  useSampleState,
} from "../use-sample-workbench.js";
import { reviewSessionId } from "../route-label-review.js";
const harnesses = [
  "Claude Code",
  "Codex",
  "Cursor",
  "Hermes",
  "Pi",
  "Grok Build",
  "Muse Code",
  "Antigravity",
  "OpenCode",
];
function providerField(
  label: string,
  value: string,
  change: (value: string) => void,
): ReactElement {
  return (
    <label>
      {label}
      <select aria-label={label} value={value} onChange={(event) => change(event.target.value)}>
        {harnesses.map((name) => (
          <option key={name}>{name}</option>
        ))}
      </select>
    </label>
  );
}
export function Runner({ delegated }: { delegated: boolean }): ReactElement {
  const state = useSampleState();
  const [lead, setLead] = useState("Claude Code");
  const [peer, setPeer] = useState("OpenCode");
  const [task, setTask] = useState("Update the Atlas departures board");
  const [threads, setThreads] = useState<string[]>([]);
  const [parent, setParent] = useState("");
  const id = state.selectedSessionId ?? reviewSessionId;
  const current = state.sessions.find((s) => s.sessionId === id);
  function run(): void {
    if (!task.trim()) return;
    if (delegated) setParent(id);
    setThreads(runAssignments(task.trim(), [lead, peer], delegated ? id : undefined));
  }
  const taskForm = (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        run();
      }}
    >
      <div className="pair-fields">
        {providerField("Implementation", lead, setLead)}
        {providerField("Tests", peer, setPeer)}
      </div>
      <label>
        Task
        <textarea
          aria-label="Task"
          rows={2}
          value={task}
          onChange={(event) => setTask(event.target.value)}
        />
      </label>
      <button type="submit" className="tour-primary" disabled={!task.trim()}>
        {delegated ? "Send to subagents" : "Send to both chats"} ↗
      </button>
    </form>
  );
  const threadList = (
    <div className="tour-threads">
      <h3>{delegated ? "Delegated chats" : "Parallel chats"}</h3>
      {delegated && (
        <button type="button" onClick={() => showSampleSession(parent)}>
          ← Parent chat
        </button>
      )}
      {threads.map((thread) => {
        const session = state.sessions.find((item) => item.sessionId === thread);
        return (
          <button
            type="button"
            key={thread}
            onClick={() => showSampleSession(thread)}
            aria-pressed={thread === id}
          >
            {session?.providerId} <small>{session?.status}</small>
          </button>
        );
      })}
    </div>
  );
  const switcher = current && (
    <label className="handoff">
      Continue this chat with
      <select
        aria-label="Continue this chat with"
        value={current.providerId}
        onChange={(event) => handOff(id, event.target.value)}
      >
        {!harnesses.includes(current.providerId) && (
          <option value={current.providerId}>Sample agent</option>
        )}
        {harnesses.map((name) => (
          <option key={name}>{name}</option>
        ))}
      </select>
    </label>
  );
  return (
    <>
      <h2>{delegated ? "Delegate a task" : "Run a task in parallel"}</h2>
      <p>
        {delegated
          ? "Give implementation and tests to two subagents. Their results return to the parent chat."
          : "Choose two harnesses. One prompt opens an implementation chat and a test chat."}
      </p>
      {taskForm}
      {threads.length > 0 && threadList}
      {!delegated && switcher}
    </>
  );
}
