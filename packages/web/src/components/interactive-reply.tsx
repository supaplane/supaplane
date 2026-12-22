import { useState } from "react";
import type { HtmlRender } from "@echohello/protocol";
import { Button } from "./button.js";

// The outer document owns frame-src so the inner document cannot relax it
// by replacing itself. Never interpolate model markup into the outer DOM.
export function visualDocument(html: string) {
  const policy =
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; frame-src about:; base-uri 'none'; form-action 'none'; connect-src 'none'; worker-src 'none'";
  const head = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="referrer" content="no-referrer"><meta http-equiv="x-dns-prefetch-control" content="off"><style>body{margin:0;font:14px system-ui;color-scheme:light dark;color:CanvasText;background:Canvas}</style>`;
  const source = (head + html)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;");
  return (
    head +
    `<iframe title="Visual" sandbox="allow-scripts" style="border:0;width:100%;height:100vh;display:block" srcdoc="${source}"></iframe>`
  );
}

function saveSource(html: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([html], { type: "text/plain" }));
  link.download = "visual.html.txt";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

export function InteractiveReply({ visual }: { visual: HtmlRender }) {
  const [running, setRunning] = useState(false);
  return (
    <article className="assistant-message">
      <strong>{visual.title}</strong>
      <p>{visual.fallback}</p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <Button variant="secondary" onClick={() => setRunning(!running)}>
          {running ? "Stop visual" : "Run visual"}
        </Button>
        <Button variant="secondary" onClick={() => saveSource(visual.html)}>
          Save source
        </Button>
      </div>
      {running && (
        <iframe
          title={visual.title}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          srcDoc={visualDocument(visual.html)}
          style={{
            display: "block",
            width: "100%",
            height: visual.height ?? 360,
            border: 0,
            marginTop: 8,
          }}
        />
      )}
      <details>
        <summary>HTML source</summary>
        <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{visual.html}</pre>
      </details>
    </article>
  );
}
