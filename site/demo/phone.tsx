import { type ReactElement, useLayoutEffect, useRef, useState } from "react";

import type { TranscriptEntry, WorkbenchState } from "../../packages/web/src/state/workbench.js";
import { MarkdownView } from "../../packages/web/src/components/MarkdownView.js";
import { sendSampleMessage, useSampleState } from "./use-sample-workbench.js";
import { hasRevision, reviewSessionId, revisionPrompt } from "./route-label-review.js";

function renderRow(
  item: WorkbenchState["sessions"][number],
  entries: TranscriptEntry[],
  open: (id: string) => void,
): ReactElement {
  const lastQuestion = entries.filter((entry) => entry.kind === "user").at(-1);
  return (
    <button
      key={item.sessionId}
      type="button"
      className="phone-session"
      data-session={item.sessionId}
      onClick={() => open(item.sessionId)}
    >
      <span>
        <strong>{item.title ?? item.providerId}</strong>
        {lastQuestion && <span className="last-question">{lastQuestion.text}</span>}
        <small>{item.status}</small>
      </span>
      <i aria-hidden="true">›</i>
    </button>
  );
}

function renderEntry(entry: TranscriptEntry, inspect: boolean): ReactElement {
  if (entry.kind === "tool") {
    return (
      <details key={entry.id} open={inspect || undefined}>
        <summary>{entry.text}</summary>
        <pre>{JSON.stringify(entry.detail, null, 2)}</pre>
      </details>
    );
  }
  return (
    <article className={entry.kind === "user" ? "phone-question" : "phone-answer"} key={entry.id}>
      <small>{entry.kind === "user" ? "You" : "Agent"}</small>
      {entry.kind === "message" ? (
        <MarkdownView source={entry.text} className="phone-markdown" />
      ) : (
        <p>{entry.text}</p>
      )}
    </article>
  );
}

interface PhoneProps {
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  inspect: boolean;
  touring: boolean;
}

export function Phone({ selectedId, onSelect, inspect, touring }: PhoneProps): ReactElement {
  const { sessions, workspaces, transcripts } = useSampleState();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const session = sessions.find((item) => item.sessionId === selectedId);
  const entries = session ? (transcripts[session.sessionId] ?? []) : [];
  const draft = selectedId ? (drafts[selectedId] ?? "") : "";
  const list = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const opener = useRef<string | null>(null);
  const stickToEnd = useRef(false);

  useLayoutEffect(() => {
    if (!opener.current) return;
    if (selectedId) {
      heading.current?.focus({ preventScroll: true });
    } else if (opener.current) {
      const row = list.current?.querySelector<HTMLButtonElement>(
        `[data-session="${CSS.escape(opener.current)}"]`,
      );
      row?.focus({ preventScroll: true });
    }
  }, [selectedId]);

  useLayoutEffect(() => {
    const log = transcript.current;
    if (stickToEnd.current && log) log.scrollTop = log.scrollHeight;
  }, [selectedId, entries.length]);

  function send(): void {
    if (!selectedId || !draft.trim()) return;
    stickToEnd.current = true;
    if (sendSampleMessage(selectedId, draft.trim())) {
      setDrafts((value) => ({ ...value, [selectedId]: "" }));
    }
  }

  function openSession(id: string): void {
    opener.current = id;
    stickToEnd.current = false;
    onSelect(id);
  }

  if (!session) {
    return (
      <div className="phone-list" ref={list}>
        <h3>Sessions</h3>
        <p className="phone-connection">Sample workspaces</p>
        {workspaces.map((work) => {
          const rows = sessions.filter((item) => item.workspaceId === work.workspaceId);
          if (rows.length === 0) return null;
          return (
            <section
              className="phone-group"
              aria-label={work.repoName ?? work.cwd}
              key={work.workspaceId}
            >
              <h4>
                {work.repoName ?? work.cwd}
                {work.branch && ` / ${work.branch}`}
              </h4>
              {rows.map((item) => renderRow(item, transcripts[item.sessionId] ?? [], openSession))}
            </section>
          );
        })}
      </div>
    );
  }

  return (
    <div className="phone-thread">
      <div className="phone-thread-head">
        <button
          type="button"
          onClick={() => {
            opener.current = selectedId;
            onSelect(null);
          }}
          aria-label="Back to sample sessions"
        >
          ‹ Sessions
        </button>
        <h3 ref={heading} tabIndex={-1}>
          {session.title ?? session.providerId}
        </h3>
      </div>
      <div
        className="phone-messages"
        ref={transcript}
        role="log"
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Let keyboard readers scroll the transcript while focus stays inside the phone.
        tabIndex={0}
        aria-label="Session transcript"
        aria-live={touring ? "off" : "polite"}
        aria-relevant="additions"
        onScroll={(event) => {
          const log = event.currentTarget;
          stickToEnd.current = Math.ceil(log.scrollTop + log.clientHeight) >= log.scrollHeight;
        }}
      >
        {entries.length === 0 && <p>Send the first message in this session.</p>}
        {entries.map((entry) => renderEntry(entry, inspect))}
      </div>
      <form
        className="phone-composer"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        {selectedId === reviewSessionId && !draft && !hasRevision(entries) && (
          <button
            type="button"
            className="revision-suggestion"
            onClick={() => {
              setDrafts((value) => ({ ...value, [reviewSessionId]: revisionPrompt }));
              composer.current?.focus();
            }}
          >
            Keep the airport code
          </button>
        )}
        <textarea
          ref={composer}
          aria-label="Follow-up message"
          placeholder="Message the agent…"
          rows={2}
          value={draft}
          onChange={(event) => {
            const value = event.currentTarget.value;
            setDrafts((previous) => ({ ...previous, [session.sessionId]: value }));
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              send();
            }
          }}
        />
        <button type="submit" disabled={!draft.trim()} aria-label="Send follow-up">
          ↑
        </button>
      </form>
    </div>
  );
}
