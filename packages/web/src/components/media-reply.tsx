import { createContext, useContext, useState, useEffect, useRef } from "react";
import type { MediaItem } from "@echohello/protocol";
import { Button } from "./button.js";

export const MediaReader = createContext<{
  sessionId: string;
  readMedia: (sessionId: string, id: string) => Promise<{ mime: string; base64: string }>;
} | null>(null);

function MediaTile({ item }: { item: MediaItem }) {
  const reader = useContext(MediaReader);
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const [zoom, setZoom] = useState(false);
  const [copy, setCopy] = useState("Copy image");
  const dialog = useRef<HTMLDialogElement>(null);
  const sessionId = reader?.sessionId;
  const read = reader?.readMedia;
  useEffect(() => {
    if (!read || !sessionId) return;
    let disposed = false;
    let src = "";
    async function load() {
      try {
        const data = await read!(sessionId!, item.id);
        if (disposed) return;
        if (data.mime !== item.mime) {
          setFailed(true);
          return;
        }
        const bytes = Uint8Array.from(atob(data.base64), (c) => c.charCodeAt(0));
        src = URL.createObjectURL(new Blob([bytes], { type: item.mime }));
        setUrl(src);
      } catch {
        if (!disposed) setFailed(true);
      }
    }
    void load();
    return () => {
      disposed = true;
      if (src) URL.revokeObjectURL(src);
    };
  }, [read, sessionId, item, attempt]);
  async function copyImage() {
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      canvas.getContext("2d")?.drawImage(image, 0, 0);
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done));
      if (!blob) return setCopy("Copy unavailable");
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      setCopy("Copied");
    } catch {
      setCopy("Copy unavailable");
    }
  }
  if (failed || !reader)
    return (
      <div>
        {item.alt}{" "}
        <Button
          variant="secondary"
          onClick={() => {
            setFailed(false);
            retry(attempt + 1);
          }}
        >
          Retry
        </Button>
      </div>
    );
  if (!url) return <span>{item.alt}…</span>;
  const captions =
    "data:text/vtt;charset=utf-8," +
    encodeURIComponent(
      item.captions ?? "WEBVTT\n\n00:00.000 --> 00:05.000\n" + item.alt.replace(/[<>\r\n]/g, " "),
    );
  const style = { width: "100%", maxHeight: 320 };
  return (
    <div style={{ minWidth: 0 }}>
      {item.mime.startsWith("image/") ? (
        <>
          <button
            type="button"
            aria-label={"Expand " + item.alt}
            style={{
              width: "100%",
              border: 0,
              padding: 0,
              background: "transparent",
              cursor: "zoom-in",
            }}
            onClick={() => dialog.current?.showModal()}
          >
            <img src={url} alt={item.alt} style={{ ...style, objectFit: "contain" }} />
          </button>
          <dialog ref={dialog} style={{ maxWidth: "90vw", maxHeight: "90vh" }}>
            <Button variant="secondary" onClick={() => dialog.current?.close()}>
              Close
            </Button>
            <Button variant="secondary" onClick={() => setZoom(!zoom)}>
              {zoom ? "Fit" : "Zoom"}
            </Button>
            <div style={{ overflow: "auto", maxHeight: "75vh", width: "80vw" }}>
              <img
                alt={item.alt}
                src={url}
                style={{ width: zoom ? "200%" : "100%", maxWidth: "none" }}
              />
            </div>
          </dialog>
          <Button variant="secondary" onClick={copyImage}>
            {copy}
          </Button>{" "}
        </>
      ) : item.mime.startsWith("video/") ? (
        <>
          <video controls preload="metadata" style={style} aria-label={item.alt} src={url}>
            <track
              kind="captions"
              label={item.captions ? "Captions" : "Description"}
              src={captions}
              default={!!item.captions}
            />
          </video>
          <span style={{ display: "inline-block", paddingBlock: 6 }}>{item.alt}</span>
        </>
      ) : (
        <>
          <audio controls preload="metadata" style={style} aria-label={item.alt} src={url}>
            <track
              kind="captions"
              label={item.captions ? "Captions" : "Description"}
              src={captions}
              default={!!item.captions}
            />
          </audio>
          <span style={{ display: "inline-block", paddingBlock: 6 }}>{item.alt}</span>
        </>
      )}
      <a
        style={{ display: "inline-block", marginInlineStart: 12, paddingBlock: 6 }}
        href={url}
        download={"media-" + item.id + "." + item.mime.split("/")[1]}
      >
        Download
      </a>
    </div>
  );
}
export function MediaReply({ items, caption }: { items: MediaItem[]; caption: string }) {
  return (
    <figure style={{ margin: 0 }}>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,220px),1fr))",
          gap: 12,
        }}
      >
        {items.map((item) => (
          <MediaTile key={item.id} item={item} />
        ))}
      </div>
      <figcaption style={{ marginTop: 10 }}>{caption}</figcaption>
    </figure>
  );
}
