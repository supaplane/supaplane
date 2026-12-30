import { useEffect, useRef, useState } from "react";
import { TranscriptSearchResultSchema, type TranscriptHit } from "@echohello/protocol";
import "./transcript-history.css";
import { workspaceLabel, type WorkbenchState } from "../state/workbench.js";
import { searchLibrary } from "../state/session-library.js";
import { FoldIcon } from "./fold-icon.js";
import { Modal } from "./modal.js";

const pages = {
  home: "Home",
  activities: "Activities",
  tasks: "Tasks",
  stats: "Stats",
  archive: "Archive",
} as const;
export type Page = keyof typeof pages;

export function WorkbenchNav({
  state,
  page,
  unread,
  ready,
  navigate,
  select,
  add,
  settings,
}: {
  state: WorkbenchState;
  page: Page;
  unread: number;
  ready: boolean;
  navigate: (page: Page) => void;
  select: (id: string) => void;
  add: () => void;
  settings: () => void;
}) {
  const [open, setOpen] = useState(false);
  const picker = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const selected = state.workspaces.find((w) => w.workspaceId === state.selectedWorkspaceId);
  const name = selected ? workspaceLabel(selected) : "Supaplane";
  useEffect(() => {
    if (!open) return;
    function outside(e: Event) {
      if (e.target instanceof Node && !picker.current?.contains(e.target)) setOpen(false);
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [open]);
  return (
    <nav className="workbench-rail" aria-label="Main navigation">
      <div
        ref={picker}
        role="group"
        aria-label="Workspaces"
        onKeyDown={(e) => {
          if (e.key === "Escape" && open) {
            e.stopPropagation();
            setOpen(false);
            trigger.current?.focus();
          }
        }}
      >
        <button
          ref={trigger}
          type="button"
          title={`Switch workspace · ${name}`}
          aria-label="Switch workspace"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <span className="workspace-mark">{name.slice(0, 2).toUpperCase()}</span>
        </button>
        {open && (
          <div className="workspace-picker">
            <h2>Workspaces</h2>
            {state.workspaces.map((w) => (
              <button
                type="button"
                key={w.workspaceId}
                title={w.cwd}
                aria-current={w === selected ? "location" : undefined}
                onClick={() => {
                  setOpen(false);
                  select(w.workspaceId);
                  trigger.current?.focus();
                }}
              >
                <span className="workspace-mark">
                  {workspaceLabel(w).slice(0, 2).toUpperCase()}
                </span>
                <span>
                  {workspaceLabel(w)}
                  <small>{w.branch ?? w.cwd}</small>
                </span>
                {w === selected && <span aria-hidden="true">✓</span>}
              </button>
            ))}
            <button
              type="button"
              disabled={!ready}
              onClick={() => {
                setOpen(false);
                add();
              }}
            >
              <FoldIcon name="plus" />
              Add workspace
            </button>
          </div>
        )}
      </div>
      {(Object.keys(pages) as Page[]).map((id) => (
        <button
          key={id}
          type="button"
          aria-current={id === page ? "page" : undefined}
          title={id === "tasks" ? "Scheduled tasks" : pages[id]}
          onClick={() => navigate(id)}
        >
          <FoldIcon name={id} />
          {pages[id]}
          {id === "activities" && unread > 0 && (
            <span className="rail-unread" aria-label={`${unread} unread`} />
          )}
        </button>
      ))}
      <button type="button" className="rail-settings" onClick={settings}>
        <FoldIcon name="settings" />
        Settings
      </button>
    </nav>
  );
}

export function SearchDialog({
  state,
  select,
  close,
  searchHistory,
}: {
  state: WorkbenchState;
  select: (type: "workspace" | "session", id: string) => void;
  close: () => void;
  searchHistory: (args: unknown) => Promise<unknown>;
}) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<TranscriptHit>();
  const [history, setHistory] = useState<{ query: string; hits: TranscriptHit[] | null }>();
  const term = query.trim();
  useEffect(() => {
    setHistory(undefined);
    if (!term) return;
    let current = true;
    async function load() {
      try {
        const { hits } = TranscriptSearchResultSchema.parse(await searchHistory({ query: term }));
        if (current) setHistory({ query: term, hits });
      } catch {
        if (current) setHistory({ query: term, hits: null });
      }
    }
    const timer = setTimeout(() => void load(), 180);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [term, state.connection, searchHistory]);
  const hits = history?.query === term ? history.hits : undefined;
  const saved = (hits ?? []).map((hit) => {
    const session = state.sessions.find((s) => s.sessionId === hit.sessionId);
    const label = session?.title || session?.summary || `Session ${hit.sessionId.slice(0, 8)}`;
    const match = hit.text.toLowerCase().indexOf(term.toLowerCase().split(/\s+/)[0] ?? "");
    const start = Math.max(0, match - 32);
    return {
      type: "history" as const,
      id: hit.id,
      title: `History · ${label} · ${new Date(hit.ts).toLocaleDateString()}`,
      detail: `${hit.role === "user" ? "You" : "Assistant"}: ${start ? "…" : ""}${hit.text.slice(start, start + 180)}`,
      hit,
    };
  });
  const results = [...searchLibrary(state, query), ...saved];
  const active = Math.min(index, results.length - 1);
  function choose(item: (typeof results)[number]) {
    if (item.type !== "history") return select(item.type, item.id);
    setPreview(item.hit);
    input.current?.focus();
  }
  function back() {
    setPreview(undefined);
    input.current?.focus();
  }
  return (
    <Modal title="Search" onClose={close}>
      <input
        ref={input}
        maxLength={256}
        type="search"
        aria-label="Search workspaces, runs, threads and history"
        placeholder="Search workspaces, runs, threads and history"
        className="library-query"
        value={query}
        onChange={(e) => {
          setPreview(undefined);
          setQuery(e.target.value);
          setIndex(0);
        }}
        role="combobox"
        aria-expanded={!preview}
        aria-controls="library-results"
        aria-activedescendant={!preview && active >= 0 ? `result-${active}` : undefined}
        onKeyDown={(e) => {
          if (preview) {
            if (e.key === "Escape") {
              e.preventDefault();
              back();
            }
            return;
          }
          if (e.nativeEvent.isComposing || !results.length) return;
          if (e.key === "Enter") {
            const item = results[active];
            if (item) choose(item);
          } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const next =
              (active + (e.key === "ArrowDown" ? 1 : -1) + results.length) % results.length;
            setIndex(next);
            document.getElementById(`result-${next}`)?.scrollIntoView({ block: "nearest" });
          }
        }}
      />
      {preview && (
        <section className="transcript-preview" aria-label="Saved message">
          <div>
            <button type="button" onClick={back}>
              ← Results
            </button>
            {state.sessions.some((s) => s.sessionId === preview.sessionId) && (
              <button type="button" onClick={() => select("session", preview.sessionId)}>
                Open session
              </button>
            )}
          </div>
          <small>
            {preview.role === "user" ? "You" : "Assistant"} ·{" "}
            {new Date(preview.ts).toLocaleString()} · {preview.sessionId}
          </small>
          <textarea readOnly aria-label="Saved message text" rows={10} value={preview.text} />
        </section>
      )}
      <div
        hidden={!!preview}
        id="library-results"
        className="library-results"
        role="listbox"
        aria-label="Results"
      >
        {results.map((item, i) => (
          <button
            type="button"
            role="option"
            aria-selected={i === active}
            id={`result-${i}`}
            key={`${item.type}:${item.id}`}
            onClick={() => choose(item)}
          >
            <FoldIcon name={item.type === "workspace" ? "work" : "chat"} />
            <span>
              {item.title}
              <small>{item.detail}</small>
            </span>
          </button>
        ))}
      </div>
      {!preview && term && hits === undefined ? (
        <p role="status" className="muted">
          Searching history…
        </p>
      ) : !preview && hits === null ? (
        <p role="status" className="muted">
          Saved history is unavailable.
        </p>
      ) : (
        !preview &&
        !results.length && (
          <p role="status" className="muted">
            No matching workspaces, sessions or messages.
          </p>
        )
      )}
    </Modal>
  );
}
