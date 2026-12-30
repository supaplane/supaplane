import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { useWorkbench } from "../state/use-workbench.js";
import type { useSessionLibrary } from "../state/session-library.js";
import { canSend, type TranscriptEntry } from "../state/workbench.js";
import { Composer } from "./Composer.js";
import { ToolEntry } from "./tool-entry.js";
import {
  activityFeed,
  filterActivities,
  markRead,
  type Activity,
  type ReadFilter,
  type StatusFilter,
} from "./activity-feed.js";
import "./activities.css";

type Workbench = ReturnType<typeof useWorkbench>;
const MINUTE_MS = 60_000;
const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 1440;
const REFRESH_MS = 15_000;
const SPLIT_WIDTH = 840;
const FOLLOW_DISTANCE = 48;

export function useActivityReads(
  { state }: Workbench,
  library: ReturnType<typeof useSessionLibrary>,
) {
  const { sessions, workspaces, transcripts } = state;
  const { reads, acknowledge: save } = library;
  const rows = useMemo(
    () => activityFeed({ sessions, workspaces, transcripts }, reads),
    [sessions, workspaces, transcripts, reads],
  );
  const acknowledge = useCallback(
    (items: Activity[]) => {
      save(markRead({}, items));
    },
    [save],
  );
  return { rows, unreadCount: rows.filter((row) => row.unread).length, acknowledge };
}

interface Props {
  workbench: Workbench;
  onOpenRun: () => void;
  reads: ReturnType<typeof useActivityReads>;
}

function Filter<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: T[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="activity-options" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={value === option}
          onClick={() => onChange(option)}
        >
          {option}
        </button>
      ))}
    </div>
  );
}

function Status({ row }: { row: Activity }) {
  return (
    <span className="activity-status" data-status={row.session.status}>
      {row.status}
    </span>
  );
}

function age(time: number, now: number) {
  const minutes = Math.floor((now - time) / MINUTE_MS);
  if (minutes < 1) return "Now";
  if (minutes < MINUTES_PER_HOUR) return `${minutes}m`;
  if (minutes < MINUTES_PER_DAY) return `${Math.floor(minutes / MINUTES_PER_HOUR)}h`;
  return `${Math.floor(minutes / MINUTES_PER_DAY)}d`;
}

export function Activities({ workbench, onOpenRun, reads }: Props) {
  const { rows, unreadCount, acknowledge } = reads;
  const { dispatch, state } = workbench;
  const [read, setRead] = useState<ReadFilter>("All");
  const [status, setStatus] = useState<StatusFilter>("Any status");
  const [now, setNow] = useState(Date.now);
  const [threadId, setThreadId] = useState<string | null | undefined>();
  const feed = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const visible = filterActivities(rows, read, status);
  const selected = rows.find((row) => row.session.sessionId === threadId);
  const working = rows.filter((row) => row.working).length;

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, []);

  // Open once on desktop. Filtering or receiving a new reply must never
  // advance through the unread list and acknowledge other conversations.
  useLayoutEffect(() => {
    if (threadId !== undefined || !rows[0] || !feed.current) return;
    const first = rows[0].session.sessionId;
    setThreadId(feed.current.clientWidth >= SPLIT_WIDTH ? first : null);
  }, [rows, threadId]);

  useLayoutEffect(() => {
    if (!selected) return;
    const { sessionId } = selected.session;
    if (state.selectedSessionId !== sessionId) dispatch({ type: "select-session", sessionId });
  }, [selected, dispatch, state.selectedSessionId]);

  useEffect(() => {
    if (!selected?.unread) return;
    const seen = () => {
      if (!document.hidden) acknowledge([selected]);
    };
    seen();
    document.addEventListener("visibilitychange", seen);
    return () => document.removeEventListener("visibilitychange", seen);
  }, [selected, acknowledge]);

  const close = useCallback(() => {
    setThreadId(null);
    requestAnimationFrame(() => {
      if (opener.current?.isConnected) opener.current.focus();
      else feed.current?.focus();
    });
  }, []);

  useEffect(() => {
    if (!threadId) return;
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.defaultPrevented && !event.isComposing) close();
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [threadId, close]);

  return (
    <div className="activities" ref={feed} tabIndex={-1}>
      <section className="activity-list" aria-label="Activities">
        <header>
          <div className="activity-line">
            <h1>Activities</h1>
            <span>
              {unreadCount} unread <span className="activity-divider">·</span> {working} working
            </span>
            <button type="button" disabled={!unreadCount} onClick={() => acknowledge(rows)}>
              Mark all as read
            </button>
          </div>
          <div className="activity-filters">
            <Filter<ReadFilter>
              label="Read state"
              options={["All", "Unread", "Read"]}
              value={read}
              onChange={setRead}
            />
            <Filter<StatusFilter>
              label="Run status"
              options={["Any status", "Working", "Not working"]}
              value={status}
              onChange={setStatus}
            />
          </div>
        </header>
        <div className="activity-rows">
          {visible.map((row) => (
            <button
              type="button"
              key={row.session.sessionId}
              className="activity-row"
              aria-current={row === selected}
              data-unread={row.unread}
              onClick={(event) => {
                opener.current = event.currentTarget;
                setThreadId(row.session.sessionId);
              }}
            >
              {row.unread && <span className="sr-only">Unread</span>}
              <span aria-hidden="true" className="activity-avatar" data-provider={row.provider}>
                {row.provider === "Codex" ? "X" : row.provider[0]}
              </span>
              <span className="activity-copy">
                <span>
                  {row.provider}
                  <span className="activity-divider">/</span>
                  {row.workspace}
                </span>
                <strong>{row.title}</strong>
                <span>{row.preview}</span>
              </span>
              <span className="activity-meta">
                <time title={new Date(row.time).toLocaleString()}>{age(row.time, now)}</time>
                <Status row={row} />
              </span>
            </button>
          ))}
          {!visible.length && (
            <p className="activity-empty" role="status">
              {rows.length
                ? "No activities match these filters."
                : state.loading
                  ? "Loading activities…"
                  : "No activities yet."}
            </p>
          )}
        </div>
      </section>
      {selected && (
        <section className="activity-thread" aria-label="Thread">
          <header>
            <div className="activity-line">
              <h2>Thread</h2>
              <button
                type="button"
                onClick={() => {
                  dispatch({ type: "select-session", sessionId: selected.session.sessionId });
                  onOpenRun();
                }}
              >
                Open run <span aria-hidden="true">↗</span>
              </button>
              <button type="button" aria-label="Close thread" onClick={close}>
                ×
              </button>
            </div>
            <div className="activity-line">
              <h3>{selected.title}</h3>
              <Status row={selected} />
            </div>
            <p>
              {selected.workspace}
              {selected.branch && (
                <>
                  <span className="activity-divider">/</span>
                  {selected.branch}
                </>
              )}
            </p>
          </header>
          <Thread key={selected.session.sessionId} row={selected} workbench={workbench} />
        </section>
      )}
    </div>
  );
}

const Message = memo(function Message({
  entry,
  provider,
}: {
  entry: TranscriptEntry;
  provider: string;
}) {
  if (entry.kind === "tool") return <ToolEntry entry={entry} />;
  if (entry.kind === "reasoning") {
    return (
      <details>
        <summary>Reasoning</summary>
        {entry.text}
      </details>
    );
  }
  const user = entry.kind === "user";
  return (
    <article data-kind={entry.kind}>
      <strong>{user ? "You" : provider}</strong>
      <time>
        {new Date(entry.ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
      </time>
      <p>{entry.text || entry.render?.fallback}</p>
      {entry.delivery && entry.delivery !== "sent" && <small>Delivery: {entry.delivery}</small>}
    </article>
  );
});

function Thread({ row, workbench }: { row: Activity; workbench: Workbench }) {
  const { session, entries } = row;
  const { sessionId } = session;
  const { state, dispatch, send, stop, operation, stoppingSessionId } = workbench;
  const log = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  useLayoutEffect(() => {
    if (log.current && following.current) log.current.scrollTop = log.current.scrollHeight;
  }, [entries]);
  return (
    <>
      <div
        className="activity-log"
        role="log"
        ref={log}
        tabIndex={-1}
        onScroll={({ currentTarget: el }) => {
          following.current = el.scrollHeight - el.clientHeight - el.scrollTop < FOLLOW_DISTANCE;
        }}
      >
        {entries.map((entry) => (
          <Message key={entry.id} entry={entry} provider={row.provider} />
        ))}
        {!entries.length && <p>{session.summary || "No messages available for this run."}</p>}
        {session.status === "waiting" && (
          <p className="activity-notice">
            {session.pendingPermission?.reason || "Waiting for agent input."}
          </p>
        )}
      </div>
      <Composer
        session={session}
        draft={state.drafts[sessionId] ?? ""}
        connected={state.connection === "connected"}
        synchronised={state.synchronised}
        stopping={stoppingSessionId === sessionId}
        enabled={state.selectedSessionId === sessionId && canSend(state) && !operation}
        pending={state.pending[sessionId]?.phase ?? null}
        onChange={(value) => dispatch({ type: "draft", sessionId, value })}
        onSend={send}
        onStop={stop}
        onDismissUncertain={() => dispatch({ type: "dismiss-uncertain", sessionId })}
      />
    </>
  );
}
