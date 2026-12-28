import { MediaReply } from "./media-reply.js";
import { InteractiveReply } from "./interactive-reply.js";
import {
  lazy,
  memo,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import type { SessionState } from "@echohello/protocol";
import type { TranscriptEntry } from "../state/workbench.js";
import { AppReply } from "./mcp-app.js";
import { MarkdownView } from "./MarkdownView.js";
import { ToolEntry } from "./tool-entry.js";
import { createTranscriptMeasurements } from "./transcript-measurements.js";
import { FoldIcon } from "./fold-icon.js";
import { Button } from "./button.js";
import { ExternalLinkDialog } from "./external-link-dialog.js";

const StreamingMarkdownView = lazy(async () => {
  const { StreamingMarkdownView: Component } = await import("./StreamingMarkdownView.js");
  return { default: Component };
});

function detailText(detail: unknown): string {
  return typeof detail === "string" ? detail : (JSON.stringify(detail, null, 2) ?? "");
}

const EXTERNAL_LINK_PROTOCOLS = new Set(["http:", "https:", "ftp:", "mailto:", "tel:", "xmpp:"]);

const FOLLOW_THRESHOLD_PX = 80;

function streamingExternalLink(target: EventTarget | null): URL | null {
  if (!(target instanceof Element)) return null;
  const link = target.closest<HTMLAnchorElement>("[data-streaming-markdown] a[href]");
  if (!link) return null;
  try {
    const url = new URL(link.href);
    return url.origin === window.location.origin ? null : url;
  } catch {
    return null;
  }
}

const TranscriptItem = memo(function TranscriptItem({
  entry,
  activePermission,
  streaming,
}: {
  entry: TranscriptEntry;
  activePermission: boolean;
  streaming: boolean;
}) {
  if (entry.kind === "message" && entry.media)
    return <MediaReply items={entry.media} caption={entry.text} />;
  if (entry.kind === "message" && entry.render)
    return <InteractiveReply key={entry.id} visual={entry.render} />;
  if (entry.kind === "message") {
    if (entry.app) return <AppReply key={entry.app.id} app={entry.app} />;
    return (
      <article className="assistant-message" data-streaming-markdown={streaming || undefined}>
        <span className="sr-only">Agent</span>
        {streaming ? (
          <Suspense fallback={<MarkdownView source={entry.text} className="markdown-body" />}>
            <StreamingMarkdownView source={entry.text} />
          </Suspense>
        ) : (
          <MarkdownView source={entry.text} className="markdown-body" />
        )}
      </article>
    );
  }
  if (entry.kind === "user") {
    return (
      <article className={`user-message delivery-${entry.delivery ?? "sent"}`}>
        <span className="sr-only">You</span>
        <p>{entry.text}</p>
        {entry.delivery && entry.delivery !== "sent" && (
          <small>
            {entry.delivery === "uncertain"
              ? "Delivery unconfirmed"
              : entry.delivery === "failed"
                ? "The run stopped. Your draft is available below."
                : "Sending…"}
          </small>
        )}
      </article>
    );
  }
  if (entry.kind === "permission") {
    return (
      <article className="permission-card" role="status">
        <span className="state-eyebrow">
          {activePermission ? "Permission required" : "Earlier permission request"}
        </span>
        <h3>{entry.text}</h3>
        <pre>{detailText(entry.detail)}</pre>
        <p>
          {activePermission
            ? "This agent is waiting for permission. Approval responses are not available in this renderer."
            : "The daemon no longer reports this session as waiting for this request."}
        </p>
        {activePermission && (
          <div className="permission-actions">
            <Button disabled title="Provider approval responses are not implemented">
              Allow once
            </Button>
            <Button
              variant="secondary"
              disabled
              title="Provider approval responses are not implemented"
            >
              Deny
            </Button>
          </div>
        )}
      </article>
    );
  }
  if (entry.kind === "error") {
    return (
      <article className="run-error" role="alert">
        <h3>The run stopped</h3>
        <p>{entry.text}</p>
        <details>
          <summary>Error details</summary>
          <pre>{detailText(entry.detail)}</pre>
        </details>
      </article>
    );
  }
  if (entry.kind === "reasoning") {
    return (
      <details className="tool-entry">
        <summary>
          <FoldIcon name="changes" />
          <span>Thinking</span>
        </summary>
        <MarkdownView source={entry.text} className="markdown-body reasoning-message" />
      </details>
    );
  }
  return <ToolEntry entry={entry} />;
});

export function AgentTranscript({
  entries,
  sessionId,
  status,
}: {
  entries: TranscriptEntry[];
  sessionId: string;
  status: SessionState["status"];
}) {
  const latestPermissionId = useMemo(
    () =>
      entries.reduce<string | null>(
        (latest, entry) => (entry.kind === "permission" ? entry.id : latest),
        null,
      ),
    [entries],
  );
  const [measurements] = useState(createTranscriptMeasurements);
  const measurementOptions = measurements(sessionId, entries);
  const containerRef = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const positions = useRef(new Map<string, { offset: number; following: boolean }>());
  const [showLatest, setShowLatest] = useState(false);
  const [externalLink, setExternalLink] = useState<string | null>(null);
  const [selectedRows, setSelectedRows] = useState<{
    sessionId: string;
    start: number;
    end: number;
  } | null>(null);
  const virtualizer = useVirtualizer({
    count: entries.length,
    getScrollElement: () => containerRef.current,
    ...measurementOptions,
    overscan: 8,
    rangeExtractor: (range) => {
      const indexes = defaultRangeExtractor(range);
      if (!selectedRows || selectedRows.sessionId !== sessionId) return indexes;
      const retained = new Set(indexes);
      for (
        let index = selectedRows.start;
        index <= selectedRows.end && index < entries.length;
        index++
      ) {
        retained.add(index);
      }
      return [...retained].sort((left, right) => left - right);
    },
  });

  useEffect(() => {
    function selectionChanged() {
      const selection = window.getSelection();
      function rowIndex(node: Node | null): number | null {
        const element = node instanceof Element ? node : node?.parentElement;
        const row = element?.closest<HTMLElement>(".transcript-row");
        return row && containerRef.current?.contains(row) ? Number(row.dataset.index) : null;
      }
      const anchor = rowIndex(selection?.anchorNode ?? null);
      const focus = rowIndex(selection?.focusNode ?? null);
      const next =
        selection && !selection.isCollapsed && anchor !== null && focus !== null
          ? { sessionId, start: Math.min(anchor, focus), end: Math.max(anchor, focus) }
          : null;
      setSelectedRows((previous) =>
        previous?.sessionId === next?.sessionId &&
        previous?.start === next?.start &&
        previous?.end === next?.end
          ? previous
          : next,
      );
    }
    document.addEventListener("selectionchange", selectionChanged);
    return () => document.removeEventListener("selectionchange", selectionChanged);
  }, [sessionId]);

  const scrollContext = useRef({ virtualizer, count: entries.length });
  scrollContext.current = { virtualizer, count: entries.length };

  useLayoutEffect(() => {
    const { virtualizer: currentVirtualizer, count } = scrollContext.current;
    const saved = positions.current.get(sessionId);
    following.current = saved?.following ?? true;
    setShowLatest(!following.current);
    setExternalLink(null);
    const frame = requestAnimationFrame(() => {
      if (saved && !saved.following) currentVirtualizer.scrollToOffset(saved.offset);
      else if (count) currentVirtualizer.scrollToIndex(count - 1, { align: "end" });
    });
    return () => cancelAnimationFrame(frame);
  }, [sessionId]);

  const totalSize = virtualizer.getTotalSize();
  const viewportHeight = virtualizer.scrollRect?.height;

  useLayoutEffect(() => {
    if (!following.current || window.getSelection()?.isCollapsed === false || !entries.length) {
      return;
    }
    const element = containerRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [entries, totalSize, viewportHeight, selectedRows, sessionId, showLatest]);

  function confirmExternalLink(event: MouseEvent<HTMLDivElement>): void {
    const url = streamingExternalLink(event.target);
    if (!url) return;
    event.preventDefault();
    if (EXTERNAL_LINK_PROTOCOLS.has(url.protocol)) setExternalLink(url.href);
  }

  return (
    <div className="transcript-shell">
      <div
        ref={containerRef}
        className="agent-transcript"
        id="session-conversation"
        role="tabpanel"
        aria-labelledby={`session-tab-${sessionId}`}
        aria-label="Agent conversation"
        aria-live="off"
        tabIndex={0}
        onClickCapture={confirmExternalLink}
        onAuxClickCapture={(event) => {
          if (event.button === 1) confirmExternalLink(event);
        }}
        onContextMenuCapture={(event) => {
          if (streamingExternalLink(event.target)) event.preventDefault();
        }}
        onDragStartCapture={(event) => {
          if (streamingExternalLink(event.target)) event.preventDefault();
        }}
        onScroll={() => {
          const element = containerRef.current;
          if (!element) return;
          following.current =
            element.scrollHeight - element.scrollTop - element.clientHeight < FOLLOW_THRESHOLD_PX;
          positions.current.set(sessionId, {
            offset: element.scrollTop,
            following: following.current,
          });
          setShowLatest(!following.current);
        }}
      >
        {entries.length === 0 ? (
          <div className="transcript-welcome">
            <span className="state-eyebrow">Session ready</span>
            <h2>A quiet place to ship</h2>
            <p>Send a message to start working with your agent.</p>
            <p className="muted">
              New events appear here while this renderer is connected. Earlier conversation history
              is not available from this daemon.
            </p>
          </div>
        ) : (
          <div className="virtual-transcript" style={{ height: totalSize }}>
            {virtualizer.getVirtualItems().map((row) => {
              const entry = entries[row.index];
              if (!entry) return null;
              return (
                <div
                  className="transcript-row"
                  data-index={row.index}
                  key={row.key}
                  ref={virtualizer.measureElement}
                  style={{ transform: `translateY(${row.start}px)` }}
                >
                  <TranscriptItem
                    entry={entry}
                    streaming={status === "running" && entry.streaming === true}
                    activePermission={status === "waiting" && entry.id === latestPermissionId}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
      {externalLink && (
        <ExternalLinkDialog href={externalLink} onClose={() => setExternalLink(null)} />
      )}
      {showLatest && (
        <button
          type="button"
          className="jump-latest"
          onClick={() => {
            following.current = true;
            const element = containerRef.current;
            if (element) element.scrollTop = element.scrollHeight;
            setShowLatest(false);
          }}
        >
          Jump to latest ↓
        </button>
      )}
    </div>
  );
}
