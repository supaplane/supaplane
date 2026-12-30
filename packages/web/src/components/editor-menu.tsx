import { useEffect, useRef, useState } from "react";
import type { DesktopEditor } from "../desktop-bridge.js";
import "./editor-menu.css";

const names: Record<DesktopEditor, string> = {
  zed: "Zed",
  vscode: "Visual Studio Code",
  cursor: "Cursor",
  windsurf: "Windsurf",
  sublime: "Sublime Text",
};

function ExternalIcon() {
  return (
    <svg
      aria-hidden="true"
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M8 4H3v9h9V8M8 8l6-6M10 2h4v4" />
    </svg>
  );
}

export function EditorMenu({ cwd }: { cwd: string }) {
  const desktop = typeof window === "undefined" ? undefined : window.supaplaneDesktop;
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setOpen(false);
  }, [cwd]);
  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  if (!desktop?.openEditor) return null;
  async function launch(editor: DesktopEditor) {
    if (!desktop || busy) return;
    setBusy(true);
    setError("");
    try {
      await desktop.openEditor(editor, cwd);
      setOpen(false);
    } catch (reason) {
      setError(
        String(reason).includes("Workspace access denied")
          ? "Workspace access denied. Try again and choose Allow to open the editor."
          : `Couldn’t open ${names[editor]}. Check the installation and workspace path.`,
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div
      className="editor-menu"
      role="group"
      aria-label="Open workspace in editor"
      ref={root}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          event.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        type="button"
        ref={trigger}
        disabled={!cwd || busy}
        aria-expanded={open}
        onClick={() => {
          setMore(false);
          setError("");
          setOpen(!open);
        }}
      >
        <ExternalIcon /> Open in editor
        <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12">
          <path d="m3 5 3 3 3-3" fill="none" stroke="currentColor" />
        </svg>
      </button>
      {open && (
        <div className="editor-options">
          <p>Open workspace in</p>
          {(Object.keys(names) as DesktopEditor[]).slice(0, more ? undefined : 3).map((editor) => (
            <button
              key={editor}
              type="button"
              aria-disabled={busy}
              onClick={() => void launch(editor)}
            >
              {names[editor]}
              <ExternalIcon />
            </button>
          ))}
          <button type="button" aria-expanded={more} onClick={() => setMore(!more)}>
            {more ? "Fewer editors" : "Other editor…"}
            <ExternalIcon />
          </button>
          {error && <p role="alert">{error}</p>}
        </div>
      )}
    </div>
  );
}
