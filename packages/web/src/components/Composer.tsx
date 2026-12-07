import { useEffect, useRef } from "react";
import type { SessionState } from "@echohello/protocol";
import { Button } from "./button.js";
import { FoldIcon } from "./fold-icon.js";

interface Props {
  session: SessionState | null;
  draft: string;
  connected: boolean;
  synchronised: boolean;
  stopping: boolean;
  enabled: boolean;
  pending: "sending" | "running" | "uncertain" | null;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  onDismissUncertain: () => void;
}

export function Composer({
  session,
  draft,
  connected,
  synchronised,
  stopping,
  enabled,
  pending,
  onChange,
  onSend,
  onStop,
  onDismissUncertain,
}: Props) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const running =
    session?.status === "running" || session?.status === "waiting" || pending === "running";
  useEffect(() => {
    const focusComposer = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "l") {
        event.preventDefault();
        textareaRef.current?.focus();
      }
    };
    window.addEventListener("keydown", focusComposer);
    return () => window.removeEventListener("keydown", focusComposer);
  }, []);
  const hint = !session
    ? "Choose a session to write a message."
    : !connected
      ? "Your draft is safe on this device. Sending is paused."
      : !synchronised
        ? "Refreshing daemon state. Sending is paused."
        : pending === "uncertain"
          ? "Delivery is unconfirmed. Check the transcript before sending again."
          : pending === "sending"
            ? "Waiting for the daemon to confirm this message."
            : running
              ? "The agent is working. You can prepare your next message."
              : "Enter to send · Shift+Enter for a new line";
  return (
    <footer className="composer-footer">
      <p className="composer-hint" id="composer-hint" role="status">
        {hint}
      </p>
      {pending === "uncertain" && (
        <button type="button" className="text-button" onClick={onDismissUncertain}>
          Keep this draft and continue editing
        </button>
      )}
      <div className="composer-box">
        <div className="composer-input-row">
          <textarea
            ref={textareaRef}
            aria-label={session ? `Message ${session.providerId}` : "Message the agent"}
            aria-describedby="composer-hint"
            placeholder="Message the agent…"
            value={draft}
            disabled={!session}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (enabled) onSend();
              }
            }}
          />
          <kbd className="composer-shortcut">⌘L to focus</kbd>
        </div>
        <div className="composer-toolbar">
          <span className="composer-badge">
            <FoldIcon name="model" />
            {session?.modelId ?? session?.providerId ?? "No session"}
          </span>
          {session?.modeId && (
            <span className="composer-badge">
              <FoldIcon name="mode" />
              {session.modeId}
            </span>
          )}
          <button
            type="button"
            className="composer-badge planned-control"
            disabled
            title="Issue linking is planned"
          >
            <FoldIcon name="issue" />
            <span>Link issue</span>
          </button>
          <span className="toolbar-space" />
          <button
            type="button"
            className="icon-button planned-control"
            disabled
            aria-label="Attachments unavailable"
            title="File attachments are not supported in this renderer yet"
          >
            <FoldIcon name="attachment" />
          </button>
          <button
            type="button"
            className="icon-button planned-control"
            disabled
            aria-label="Voice input unavailable"
            title="Voice input is planned"
          >
            <FoldIcon name="voice" />
          </button>
          {running ? (
            <Button className="composer-action" disabled={!connected || stopping} onClick={onStop}>
              {stopping ? "Stopping…" : "Stop"}
            </Button>
          ) : (
            <Button
              className="composer-action"
              aria-label={pending === "sending" ? "Sending message" : "Send message"}
              title="Send message"
              disabled={!enabled}
              onClick={onSend}
            >
              <FoldIcon name="send" />
            </Button>
          )}
        </div>
      </div>
    </footer>
  );
}
