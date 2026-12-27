import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { z } from "zod";
import {
  AppFrameToolSchema,
  type AppTool,
  type AppCall,
  type AppResult,
  type McpApp,
} from "@echohello/protocol";
import { Button } from "./button.js";

interface Connection {
  sessionId: string;
  ready: boolean;
  appStatus: (sessionId: string, appId: string) => Promise<boolean>;
  callApp: (input: AppCall) => Promise<AppResult>;
}
export const AppConnection = createContext<Connection | null>(null);
const request = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string().max(128), z.number().int()]).optional(),
  method: z.string().max(128),
  params: z.unknown(),
});
const init = z.object({
  protocolVersion: z.literal("2026-01-26"),
  appCapabilities: z.object({}),
  appInfo: z.object({ name: z.string(), version: z.string() }),
});
const policy =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'; worker-src 'none'; object-src 'none';";
function head(frames: string) {
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy} frame-src ${frames}"><meta name="referrer" content="no-referrer"><meta http-equiv="x-dns-prefetch-control" content="off"><style>body{margin:0;color-scheme:light dark;font:14px system-ui;color:CanvasText;background:Canvas}</style>`;
}

// Only this sandbox proxy can talk to the host. Its frame policy remains
// in force if the app attempts to navigate its own browsing context.
export function appDocument(html: string) {
  const inner = (head("'none'") + html)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;");
  return (
    head("about:") +
    `<script>
 addEventListener("message",e=>{
 const child=document.querySelector("iframe")?.contentWindow;
 if(!child)return;
 if(e.source===parent)child.postMessage(e.data,"*");
 else if(e.source===child&&e.origin==="null")parent.postMessage(e.data,"*");
 });
 </script><iframe sandbox="allow-scripts" title="App content" style="border:none;display:block;width:100%;height:100vh" srcdoc="${inner}"></iframe>`
  );
}

interface Approval {
  tool: AppTool;
  respond: (response: object) => void;
}
function AppFrame({ app, host }: { app: McpApp; host: Connection | null }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [pending, setPending] = useState<Approval | null>(null);
  const [height, setHeight] = useState(320);
  const [busy, setBusy] = useState(false);
  const [lost, setLost] = useState(false);
  const sessionId = host?.sessionId;
  const call = host?.callApp;
  const live = Boolean(host && !lost);
  useLayoutEffect(() => {
    const target = frame.current?.contentWindow;
    if (!target) return;
    let phase: "start" | "init" | "ready" = "start";
    let awaiting = false;
    let active = true;
    const send = (data: object) => {
      if (active) target.postMessage({ jsonrpc: "2.0", ...data }, "*");
    };
    function receive(event: MessageEvent) {
      if (event.source !== target || event.origin !== "null") return;
      const parsed = request.safeParse(event.data);
      if (!parsed.success) return;
      const { method, id, params } = parsed.data;
      if (method === "ui/notifications/initialized" && phase === "init" && id === undefined) {
        phase = "ready";
        send({ method: "ui/notifications/tool-input", params: { arguments: app.arguments } });
        send({ method: "ui/notifications/tool-result", params: app.result });
        return;
      }
      if (
        method === "ui/notifications/size-changed" &&
        phase === "ready" &&
        id === undefined &&
        !awaiting
      ) {
        const size = z.object({ height: z.number().finite() }).safeParse(params);
        if (size.success) setHeight(Math.min(640, Math.max(100, Math.ceil(size.data.height))));
        return;
      }
      if (id === undefined) return;
      if (method === "ping") {
        send({ id, result: {} });
        return;
      }
      if (method === "ui/initialize" && phase === "start" && init.safeParse(params).success) {
        phase = "init";
        send({
          id,
          result: {
            protocolVersion: "2026-01-26",
            hostInfo: { name: "Supaplane", version: "1" },
            hostCapabilities: live ? { serverTools: {} } : {},
            hostContext: {
              displayMode: "inline",
              theme: document.documentElement.dataset.theme === "light" ? "light" : "dark",
            },
          },
        });
        return;
      }
      if (method === "tools/call" && phase === "ready" && live && !awaiting) {
        try {
          const tool = AppFrameToolSchema.parse(JSON.parse(JSON.stringify(params)));
          if (app.actions.includes(tool.name)) {
            awaiting = true;
            setPending({
              tool,
              respond: (response) => {
                awaiting = false;
                send({ id, ...response });
              },
            });
            return;
          }
        } catch {
          /* Reject malformed, cyclic or oversized requests. */
        }
      }
      send({ id, error: { code: -32601, message: "Unavailable or not allowed" } });
    }
    window.addEventListener("message", receive);
    return () => {
      active = false;
      window.removeEventListener("message", receive);
    };
  }, [app, live]);
  async function decide(allow: boolean) {
    if (!pending || busy) return;
    setPending(null);
    if (!allow || !sessionId || !call) {
      pending.respond({ error: { code: -32000, message: "Declined" } });
      return;
    }
    setBusy(true);
    try {
      const result = await call({ sessionId, appId: app.id, tool: pending.tool });
      pending.respond({ result });
    } catch {
      pending.respond({ error: { code: -32000, message: "App connection unavailable" } });
      setLost(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <p>{live ? "Connected · actions require approval" : "Saved result · actions unavailable"}</p>
      <iframe
        ref={frame}
        title={`${app.server} app`}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        srcDoc={appDocument(app.html)}
        style={{ width: "100%", height, display: "block", border: 0, borderRadius: 12 }}
      />
      {busy && <p role="status">Waiting for {app.server}…</p>}
      {pending && (
        <section
          role="group"
          aria-label="App permission"
          style={{ padding: 16, marginTop: 12, border: "1px solid currentColor", borderRadius: 12 }}
        >
          <strong>
            Allow {app.server} to run {pending.tool.name}?
          </strong>
          <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
            {JSON.stringify(pending.tool.arguments, null, 2)}
          </pre>
          <div style={{ display: "flex", gap: 10 }}>
            <Button variant="secondary" onClick={() => decide(false)}>
              Decline
            </Button>
            <Button onClick={() => decide(true)}>Allow once</Button>
          </div>
        </section>
      )}
    </>
  );
}

export function AppReply({ app }: { app: McpApp }) {
  const connection = useContext(AppConnection);
  const [opened, setOpened] = useState(false);
  const [live, setLive] = useState<boolean | null>(null);
  const ready = connection?.ready;
  const status = connection?.appStatus;
  const sessionId = connection?.sessionId;
  useEffect(() => {
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setLive(null);
    async function check() {
      if (!opened || !ready || !sessionId || !status) return;
      try {
        const connected = await status(sessionId, app.id);
        if (current) {
          setLive(connected);
          if (connected) timer = setTimeout(check, 15000);
        }
      } catch {
        if (current) setLive(false);
      }
    }
    void check();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [opened, ready, sessionId, status, app.id]);
  const connected = live && ready;
  return (
    <article className="assistant-message">
      <strong>
        {app.server} · {app.entry}
      </strong>{" "}
      <Button variant="secondary" onClick={() => setOpened(!opened)}>
        {opened ? "Close app" : "Open app"}
      </Button>
      {opened && ready && live === null ? (
        <p>Checking app connection…</p>
      ) : (
        opened && (
          <AppFrame
            key={String(connected) + sessionId}
            host={connected ? connection : null}
            app={app}
          />
        )
      )}
    </article>
  );
}
