import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

export interface ReviewFile {
  path: string;
  before: string;
  after: string;
}

const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>File diff</title><link rel="stylesheet" href="./review.css"><main id="review"><p role="status">Loading diff…</p></main><script type="module" src="./gpui-review.js"></script></html>`;
const css = `
:root { font: 13px -apple-system, sans-serif; background: var(--fold-bg-app); color: var(--fold-text-primary); }
:root[data-theme="dark"] { color-scheme: dark; }
:root[data-theme="light"] { color-scheme: light; }
body { margin: 0; }
main { display: flex; flex-direction: column; height: 100dvh; }
header { display: flex; align-items: center; justify-content: space-between; gap: .75rem; padding: .5rem .75rem; border-bottom: 1px solid var(--fold-border-hairline); }
.review-tree { flex: 0 0 auto; max-height: 34dvh; overflow: auto; border-bottom: 1px solid var(--fold-border-hairline); }
button { font: inherit; color: inherit; background: var(--fold-bg-elevated); border: 1px solid var(--fold-border-control); border-radius: 4px; padding: .3rem .6rem; }
button:focus-visible { outline: 2px solid var(--fold-border-focus); }
section { flex: 1; min-height: 0; overflow: auto; }
p { margin: 1rem; }
`;
const types = new Map([
  [".js", "text/javascript"],
  [".wasm", "application/wasm"],
  [".css", "text/css"],
]);

const HTTP_OK = 200;
const HTTP_NOT_FOUND = 404;

async function bundleReview(): Promise<Map<string, Buffer>> {
  const out = await mkdtemp(join(tmpdir(), "supaplane-review-"));
  try {
    await promisify(execFile)(process.execPath, [
      "build",
      fileURLToPath(new URL("../web/src/gpui-review.tsx", import.meta.url)),
      "--target=browser",
      "--splitting",
      "--minify",
      "--outdir",
      out,
    ]);
    const assets = new Map<string, Buffer>();
    for (const asset of await readdir(out)) {
      if (types.has(extname(asset))) assets.set(asset, await readFile(join(out, asset)));
    }
    return assets;
  } finally {
    await rm(out, { recursive: true, force: true });
  }
}

class ReviewError extends Error {}

export async function startReview(): Promise<{
  open: (files: ReviewFile[], selectedPath: string, light: boolean) => string;
  clear: () => void;
  stop: () => void;
}> {
  const assets = await bundleReview();
  const foldTokens = await readFile(new URL("../../docs/fold-tokens.css", import.meta.url), "utf8");
  let current:
    | { token: string; files: ReviewFile[]; selectedPath: string; light: boolean }
    | undefined;
  const server = createServer((request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
    );
    const prefix = current ? `/${current.token}/` : undefined;
    if (request.method !== "GET" || !current || !prefix || !request.url?.startsWith(prefix)) {
      response.writeHead(HTTP_NOT_FOUND).end();
      return;
    }
    const name = request.url.slice(prefix.length);
    if (name === "") response.writeHead(HTTP_OK, { "Content-Type": "text/html" }).end(html);
    else if (name === "files.json") {
      response.writeHead(HTTP_OK, { "Content-Type": "application/json" }).end(
        JSON.stringify({
          files: current.files,
          selectedPath: current.selectedPath,
          light: current.light,
        }),
      );
    } else if (name === "review.css") {
      response.writeHead(HTTP_OK, { "Content-Type": "text/css" }).end(`${foldTokens}\n${css}`);
    } else {
      const asset = assets.get(name);
      const type = types.get(extname(name));
      if (asset && type) response.writeHead(HTTP_OK, { "Content-Type": type }).end(asset);
      else response.writeHead(HTTP_NOT_FOUND).end();
    }
  });
  await new Promise<void>((ready, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", ready);
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    throw new ReviewError("Diff server did not bind loopback TCP");
  }
  return {
    open(files: ReviewFile[], selectedPath: string, light: boolean): string {
      current = { token: crypto.randomUUID(), files, selectedPath, light };
      return `http://127.0.0.1:${address.port}/${current.token}/`;
    },
    clear(): void {
      current = undefined;
    },
    stop(): void {
      server.close();
      server.closeAllConnections();
    },
  };
}
