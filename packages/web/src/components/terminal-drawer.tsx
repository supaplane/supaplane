import { useCallback, useEffect, useRef, useState } from "react";
import type { SupaplaneDesktopBridge } from "../desktop-bridge.js";
import "@xterm/xterm/css/xterm.css";
import "./terminal-drawer.css";

export interface TerminalDrawerProps {
  cwd: string;
  open: boolean;
  maximized: boolean;
  onMaximize: () => void;
  onHide: () => void;
  onClose: () => void;
}

export function TerminalDrawer(props: TerminalDrawerProps) {
  const bridge = typeof window !== "undefined" && window.supaplaneDesktop?.terminal;
  if (!props.open || !props.cwd || !bridge) return null;
  return <Drawer key={props.cwd} {...props} bridge={bridge} />;
}

type Bridge = SupaplaneDesktopBridge["terminal"];
interface Tab {
  id: string;
  number: number;
}
const MAX_INPUT = 65536;
const MAX_SESSIONS = 8;
const tab = (number: number): Tab => ({ id: crypto.randomUUID(), number });

function Drawer({
  cwd,
  maximized,
  onMaximize,
  onHide,
  onClose,
  bridge,
}: TerminalDrawerProps & { bridge: Bridge }) {
  const [tabs, setTabs] = useState(() => [tab(1)]);
  const [active, setActive] = useState(1);
  const [run, setRun] = useState(false);
  const next = useRef(2);
  const current = tabs.find((t) => t.number === active);
  function add() {
    const item = tab(next.current);
    next.current += 1;
    setTabs([...tabs, item]);
    setActive(item.number);
    setRun(false);
  }
  function close(number: number) {
    const other = tabs.filter((t) => t.number !== number);
    const last = other.at(-1);
    if (!last) {
      onClose();
      return;
    }
    if (active === number) setActive(last.number);
    setTabs(other);
  }

  return (
    <section
      aria-label="Workspace terminal"
      className="terminal-drawer"
      data-maximized={maximized}
      onKeyDownCapture={(event) => {
        if (
          (event.metaKey || (event.ctrlKey && event.shiftKey)) &&
          event.key.toLowerCase() === "r"
        ) {
          event.preventDefault();
          event.stopPropagation();
          setRun(true);
        }
      }}
    >
      <div className="terminal-bar">
        <button type="button" title="Hide terminal drawer" onClick={onHide}>
          <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12">
            <path d="m3 5 3 3 3-3" stroke="currentColor" fill="none" />
          </svg>
        </button>
        <div className="terminal-tabs">
          {tabs.map((t) => (
            <div key={t.id}>
              <button
                type="button"
                aria-pressed={!run && active === t.number}
                onClick={() => {
                  setActive(t.number);
                  setRun(false);
                }}
              >
                Terminal{tabs.length > 1 && ` ${t.number}`}
              </button>
              {tabs.length > 1 && (
                <button
                  type="button"
                  aria-label={`Close terminal ${t.number}`}
                  onClick={() => close(t.number)}
                >
                  ×
                </button>
              )}
            </div>
          ))}
        </div>
        <button
          type="button"
          title="New terminal"
          disabled={tabs.length >= MAX_SESSIONS}
          onClick={add}
        >
          ＋
        </button>
        <button type="button" className="terminal-run" onClick={() => setRun(true)}>
          Insert text {window.supaplaneDesktop?.platform === "darwin" ? "⌘R" : "Ctrl+Shift+R"}
        </button>
        <button
          type="button"
          title={maximized ? "Restore terminal" : "Maximize terminal"}
          onClick={onMaximize}
        >
          <svg
            aria-hidden="true"
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
          >
            <path
              d={
                maximized
                  ? "M2 10h4v4m4-12v4h4M2 14l4-4m4-4 4-4"
                  : "M2 10v4h4m4-12h4v4M2 14l4-4m4-4 4-4"
              }
            />
          </svg>
        </button>
        <button type="button" title="Close all terminals" onClick={onClose}>
          ×
        </button>
      </div>
      {tabs.map((t) => (
        <Session
          key={t.id}
          id={t.id}
          cwd={cwd}
          bridge={bridge}
          active={current === t}
          run={current === t && run}
          dismiss={() => setRun(false)}
          restart={() => setTabs(tabs.map((item) => (item === t ? tab(t.number) : item)))}
        />
      ))}
    </section>
  );
}

function Session({
  id,
  cwd,
  bridge,
  active,
  run,
  dismiss,
  restart,
}: {
  id: string;
  cwd: string;
  bridge: Bridge;
  active: boolean;
  run: boolean;
  dismiss: () => void;
  restart: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState("");
  const [ready, setReady] = useState(false);
  const focus = useRef<() => void>(undefined);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (run) input.current?.focus();
  }, [run]);
  useEffect(() => {
    if (active && !run && ready) focus.current?.();
  }, [active, run, ready]);

  function failed(reason: unknown) {
    setStatus(
      String(reason).includes("Workspace access denied")
        ? "Workspace access denied. Restart the terminal and choose Allow."
        : "Terminal unavailable. Check your workspace and shell.",
    );
  }
  const write = useCallback(
    (data: string) => {
      for (let start = 0; start < data.length; ) {
        let end = Math.min(start + MAX_INPUT, data.length);
        if (end < data.length && /[\uD800-\uDBFF]/.test(data.charAt(end - 1))) end -= 1;
        void bridge.write(id, data.slice(start, end)).catch(failed);
        start = end;
      }
    },
    [bridge, id],
  );

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let disposed = false;
    let cleanup: (() => void) | undefined;
    async function start(container: HTMLDivElement) {
      const [{ Terminal }, { FitAddon }] = await Promise.all([
        import("@xterm/xterm"),
        import("@xterm/addon-fit"),
      ]);
      if (disposed) return;
      const terminal = new Terminal({
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: 12,
        lineHeight: 1.3,
        theme: { background: "#0b0b0b", foreground: "#f4efe7", cursor: "#ada8a0" },
        scrollback: 5000,
      });
      cleanup = () => terminal.dispose();
      const fit = new FitAddon();
      terminal.loadAddon(fit);
      terminal.open(container);
      function resize() {
        if (container.clientWidth && container.clientHeight) fit.fit();
      }
      resize();
      focus.current = () => {
        resize();
        terminal.focus();
      };
      const unsubscribe = bridge.subscribe((message) => {
        if (message.id !== id || disposed) return;
        if ("exitCode" in message) {
          setStatus(`Shell exited (${message.exitCode}).`);
          return;
        }
        terminal.write(message.data, () => {
          if (!disposed) void bridge.acknowledge(id, message.data.length).catch(failed);
        });
      });
      const observer = new ResizeObserver(resize);
      cleanup = () => {
        observer.disconnect();
        unsubscribe();
        terminal.dispose();
        void bridge.close(id).catch(() => undefined);
      };
      await bridge.create(id, cwd, terminal.cols, terminal.rows);
      if (disposed) return;
      terminal.onData(write);
      terminal.onResize(({ cols, rows }) => {
        void bridge.resize(id, cols, rows).catch(failed);
      });
      observer.observe(container);
      setReady(true);
    }
    void start(element).catch(failed);
    return () => {
      disposed = true;
      cleanup?.();
    };
  }, [bridge, id, cwd, write]);

  return (
    <div className="terminal-session" hidden={!active}>
      {status ? (
        <div role="status">
          {status}
          <button type="button" onClick={restart}>
            Restart terminal
          </button>
        </div>
      ) : (
        run && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const command = new FormData(event.currentTarget).get("command");
              if (
                ready &&
                typeof command === "string" &&
                command.trim() &&
                !/[\p{Cc}]/u.test(command)
              ) {
                write(command);
                dismiss();
              }
            }}
          >
            <input
              name="command"
              aria-label="Command"
              ref={input}
              autoComplete="off"
              placeholder="Insert into active terminal without pressing Enter"
              onKeyDown={(event) => {
                if (event.key === "Escape") dismiss();
              }}
            />
            <button disabled={!ready} type="submit">
              Insert
            </button>
          </form>
        )
      )}
      <div ref={host} className="terminal-host" />
    </div>
  );
}
