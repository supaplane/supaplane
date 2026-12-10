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
function inspectFile(sessionId: string, summary: string): void {
  showSampleSession(sessionId);
  requestAnimationFrame(() => {
    const transcript = document.querySelector<HTMLElement>(".conversation-pane .agent-transcript");
    if (transcript) transcript.scrollTop = 0;
    requestAnimationFrame(() => {
      const entries = document.querySelectorAll<HTMLDetailsElement>(
        ".conversation-pane .tool-entry",
      );
      const entry = [...entries].find(
        (item) => item.querySelector("summary")?.textContent?.trim() === summary,
      );
      if (entry) entry.open = true;
    });
  });
}
export function Runner({ delegated }: { delegated: boolean }): ReactElement {
  const state = useSampleState();
  const [lead, setLead] = useState("Claude Code");
  const [peer, setPeer] = useState("OpenCode");
  const [task, setTask] = useState("Update the Atlas departures board");
  const [threads, setThreads] = useState<string[]>([]);
  const [parent, setParent] = useState("");
  const id = state.selectedSessionId ?? reviewSessionId;
  const composerId = delegated ? "delegate-task" : "parallel-task";
  const current = state.sessions.find((s) => s.sessionId === id);
  function run(): void {
    if (!task.trim()) return;
    document.getElementById(composerId)?.hidePopover();
    if (delegated) setParent(id);
    setThreads(runAssignments(task.trim(), [lead, peer], delegated ? id : undefined));
  }
  const taskForm = (
    <form
      popover="auto"
      id={composerId}
      className="task-palette"
      aria-label="Assign a task"
      onSubmit={(event) => {
        event.preventDefault();
        run();
      }}
    >
      <h3>{delegated ? "Delegate from this chat" : "Assign one task to two chats"}</h3>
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
      <button type="submit" data-guide="assign" className="tour-primary" disabled={!task.trim()}>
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
            data-guide="thread"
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
  const files = (
    <div className="worktree-files">
      <p>Source files</p>
      <button type="button" onClick={() => inspectFile(reviewSessionId, "Edit src/route-label.js")}>
        <code>src/route-label.js</code>
        <span>+1 −1</span>
      </button>
      <button type="button" onClick={() => inspectFile("routes", "Read routes.json")}>
        <code>routes.json</code>
        <span>2 routes</span>
      </button>
    </div>
  );
  return (
    <>
      <p className="tour-eyebrow">Atlas / {delegated ? "Delegation" : "Assignments"}</p>
      <h2>{delegated ? "Subagent runs" : "Working tree"}</h2>
      <p className="branch-summary">
        <code>atlas / main</code>
      </p>
      {files}
      <button
        type="button"
        className="tour-primary"
        data-guide="compose"
        popoverTarget={composerId}
      >
        {delegated ? "Delegate a task…" : "Assign a task…"}
      </button>
      {taskForm}
      {threads.length > 0 && threadList}
      {!delegated && switcher}
    </>
  );
}
