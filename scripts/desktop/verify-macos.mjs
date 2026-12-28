import { execFile, spawn } from "node:child_process";
import { access, mkdtemp, readFile, readdir, realpath, rm } from "node:fs/promises";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { verifyIcon } from "./verify-icon.mjs";

const app = process.argv[2];
if (process.platform !== "darwin" || !app?.endsWith(".app")) {
  throw new Error("Usage: node scripts/desktop/verify-macos.mjs /absolute/path/to/Supaplane.app");
}
const bundle = path.resolve(app);
const resources = path.join(bundle, "Contents", "Resources", "app");
const root = fileURLToPath(new URL("../..", import.meta.url));
await verifyIcon(bundle, path.join(root, "brand/tiles/supaplane-charcoal-1024.png"));
const resourceRoot = await realpath(resources);
const checkLinks = async (directory) => {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const target = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) {
      const relative = path.relative(resourceRoot, await realpath(target));
      if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
        throw new Error(`Packaged resource link escapes the app: ${target}`);
      }
    } else if (entry.isDirectory()) {
      await checkLinks(target);
    }
  }
};
await checkLinks(resourceRoot);
const manifest = JSON.parse(await readFile(path.join(resources, "package.json"), "utf8"));
if (manifest.main !== "packages/desktop/dist/main.js") {
  throw new Error("Unexpected desktop entry point");
}
for (const file of [
  manifest.main,
  "packages/desktop/dist/preload.mjs",
  "packages/web/dist/index.html",
  "node_modules/@echohello/server/dist/server/exports.js",
  "node_modules/pino/pino.js",
  "node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs",
]) {
  await access(path.join(resources, file));
}
const html = await readFile(path.join(resources, "packages/web/dist/index.html"), "utf8");
for (const match of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
  const asset = match[1];
  if (asset.startsWith("/")) {
    throw new Error(`Renderer asset is not relative: ${asset}`);
  }
  if (asset.startsWith("./")) {
    await access(path.join(resources, "packages/web/dist", asset));
  }
}

const freePort = () =>
  new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        return reject(new Error("Could not allocate a port"));
      }
      server.close(() => resolve(address.port));
    });
  });
const daemonPort = await freePort();
const rendererUrl = `http://127.0.0.1:${daemonPort}/`;
let debugPort = await freePort();
while (debugPort === daemonPort) {
  debugPort = await freePort();
}
let inspectorPort = await freePort();
while (inspectorPort === daemonPort || inspectorPort === debugPort) {
  inspectorPort = await freePort();
}
const userData = await mkdtemp(path.join(os.tmpdir(), "supaplane-smoke-"));
const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([key]) =>
      !["SUPAPLANE_", "ELECTRON_", "NODE_", "VITE_"].some((prefix) => key.startsWith(prefix)),
  ),
);
env.HOME = userData;
env.PATH = "/usr/bin:/bin:/usr/sbin:/sbin";
env.SUPAPLANE_LISTEN_HOST = "127.0.0.1";
env.SUPAPLANE_LISTEN_PORT = String(daemonPort);
try {
  const nativePackages = (await readdir(path.join(resources, "node_modules/@anthropic-ai"))).filter(
    (name) => /^claude-agent-sdk-darwin-(arm64|x64)$/.test(name),
  );
  if (nativePackages.length !== 1) {
    throw new Error("Expected one packaged macOS Claude SDK executable");
  }
  const { stdout } = await promisify(execFile)(
    path.join(resources, "node_modules/@anthropic-ai", nativePackages[0], "claude"),
    ["--version"],
    { cwd: userData, env, timeout: 15000 },
  );
  if (!stdout.trim()) {
    throw new Error("Packaged Claude SDK executable returned no version");
  }
  console.log(`Verified packaged Claude SDK executable: ${stdout.trim()}`);
} catch (error) {
  await rm(userData, { recursive: true, force: true });
  throw error;
}
const child = spawn(
  path.join(bundle, "Contents/MacOS/Supaplane"),
  [
    `--user-data-dir=${userData}`,
    `--remote-debugging-port=${debugPort}`,
    `--inspect=127.0.0.1:${inspectorPort}`,
    "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1",
  ],
  { cwd: userData, env, stdio: ["ignore", "pipe", "pipe"], detached: true },
);
let output = "";
child.stdout.on("data", (data) => {
  output = (output + data).slice(-16000);
});
child.stderr.on("data", (data) => {
  output = (output + data).slice(-16000);
});
let exited = false;
child.once("exit", () => {
  exited = true;
});
const exceptions = [];
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (predicate, label) => {
  const end = Date.now() + 30000;
  while (Date.now() < end) {
    if (exited) {
      throw new Error(`App exited while waiting for ${label}:\n${output}`);
    }
    if (exceptions.length) {
      throw new Error(`Renderer exception while waiting for ${label}:\n${exceptions.join("\n")}`);
    }
    try {
      const result = await predicate();
      if (result) {
        return result;
      }
    } catch {
      /* Retry */
    }
    await pause(200);
  }
  throw new Error(`Timed out waiting for ${label}:\n${output}`);
};
let socket;
let inspectorSocket;
try {
  const health = await until(async () => {
    const response = await fetch(`http://127.0.0.1:${daemonPort}/api/health`);
    if (!response.ok) {
      return null;
    }
    const body = await response.json();
    return body.status === "ok" ? body : null;
  }, "packaged daemon health");
  const page = await until(async () => {
    const response = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
    const pages = await response.json();
    return pages.find((item) => item.type === "page" && item.url === rendererUrl);
  }, "packaged renderer");
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  let sequence = 0;
  const pending = new Map();
  const sockets = new Set();
  const assets = [];
  let acknowledged = false;
  socket.addEventListener("message", ({ data }) => {
    const message = JSON.parse(data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) {
        reject(new Error(message.error.message));
      } else {
        resolve(message.result);
      }
    }
    if (message.method === "Network.webSocketCreated") {
      sockets.add(message.params.url);
    }
    if (message.method === "Network.requestWillBeSent") {
      assets.push(message.params.request.url);
    }
    if (
      message.method === "Network.webSocketFrameReceived" &&
      message.params.response.payloadData.includes('"hello_ack"')
    ) {
      acknowledged = true;
    }
    if (message.method === "Runtime.exceptionThrown") {
      exceptions.push(
        message.params.exceptionDetails.exception?.description ??
          message.params.exceptionDetails.text,
      );
    }
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++sequence;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  await send("Network.enable");
  await send("Runtime.enable");
  await send("Page.enable");
  socket.addEventListener("message", ({ data }) => {
    const message = JSON.parse(data);
    if (message.method !== "Fetch.requestPaused") return;
    const { request, requestId } = message.params;
    const local = new URL(request.url).origin === new URL(rendererUrl).origin;
    const resume = local
      ? send("Fetch.continueRequest", { requestId })
      : send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" });
    void resume.catch((error) => exceptions.push(String(error)));
  });
  await send("Fetch.enable", {
    patterns: [{ urlPattern: "http://*" }, { urlPattern: "https://*" }],
  });
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `(() => {
      const NativeWebSocket = window.WebSocket;
      window.__packagedSmoke = { socket: null, snapshots: new Set() };
      window.WebSocket = class extends NativeWebSocket {
        constructor(url, protocols) {
          super(url, protocols);
          window.__packagedSmoke.socket = this;
          this.addEventListener('message', ({ data }) => {
            try {
              const message = JSON.parse(data);
              if (message.kind === 'rpc_response' && message.ok &&
                  ['workspace.list', 'session.list'].includes(message.rpc)) {
                window.__packagedSmoke.snapshots.add(message.rpc);
              }
            } catch { /* Ignore non-JSON frames. */ }
          });
        }
      };
    })();`,
  });
  await send("Page.reload", { ignoreCache: true });
  const state = await until(async () => {
    const result = await send("Runtime.evaluate", {
      expression:
        "({ url: location.href, mounted: !!document.querySelector('#root')?.children.length, bridge: typeof window.supaplaneDesktop?.getConnectionInfo === 'function' })",
      returnByValue: true,
    });
    const snapshot = result.result.value;
    return snapshot?.mounted && snapshot.bridge && acknowledged ? snapshot : null;
  }, "loopback renderer, preload bridge, and daemon handshake");
  await until(async () => {
    const result = await send("Runtime.evaluate", {
      expression: "window.__packagedSmoke?.snapshots.size === 2",
      returnByValue: true,
    });
    return result.result.value;
  }, "initial workspace and session snapshots");
  const fixtureEvents = [
    {
      kind: "workspace_state",
      workspace: {
        workspaceId: "packaged-smoke-workspace",
        cwd: userData,
        repoName: "Packaged smoke",
        updatedAt: 1,
      },
    },
    {
      kind: "session_state",
      session: {
        sessionId: "packaged-smoke-session",
        workspaceId: "packaged-smoke-workspace",
        providerId: "synthetic",
        status: "idle",
        startedAt: 1,
        updatedAt: 1,
      },
    },
    {
      kind: "event",
      event: {
        type: "tool.start",
        sessionId: "packaged-smoke-session",
        toolCallId: "packaged-smoke-tool",
        name: "Inspect packaged synthetic diff",
        input: { path: "fixture.ts" },
        ts: 2,
      },
    },
    {
      kind: "event",
      event: {
        type: "tool.result",
        sessionId: "packaged-smoke-session",
        toolCallId: "packaged-smoke-tool",
        output: {
          path: "fixture.ts",
          before: "export const value = 5;\n",
          after: "export const value = 6;\n",
        },
        durationMs: 1,
        ts: 3,
      },
    },
  ];
  await send("Runtime.evaluate", {
    expression: `(() => {
      const socket = window.__packagedSmoke.socket;
      for (const event of ${JSON.stringify(fixtureEvents)}) {
        socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ event }) }));
      }
    })()`,
  });
  await until(async () => {
    const result = await send("Runtime.evaluate", {
      expression: `Array.from(document.querySelectorAll('.tool-entry summary'))
        .some((summary) => summary.textContent.includes('Inspect packaged synthetic diff'))`,
      returnByValue: true,
    });
    return result.result.value;
  }, "closed synthetic structured diff");
  const closedDiff = await send("Runtime.evaluate", {
    expression: "!!document.querySelector('diffs-container')",
    returnByValue: true,
  });
  if (closedDiff.result.value || assets.some((url) => /\/DiffView-[^/]+\.js/.test(url))) {
    throw new Error("Closed tool unexpectedly loaded or rendered its diff");
  }
  await send("Runtime.evaluate", {
    expression: `Array.from(document.querySelectorAll('.tool-entry summary'))
      .find((summary) => summary.textContent.includes('Inspect packaged synthetic diff')).click()`,
  });
  await until(async () => {
    const result = await send("Runtime.evaluate", {
      expression: `(() => {
        const text = document.querySelector('diffs-container')?.shadowRoot?.textContent?.replace(/\\s/g, '') ?? '';
        return text.includes('exportconstvalue=5;') && text.includes('exportconstvalue=6;');
      })()`,
      returnByValue: true,
    });
    return result.result.value;
  }, "opened packaged structured diff contents");
  const diffAssets = assets.filter((url) => /\/DiffView-[^/]+\.js/.test(url));
  if (!diffAssets.length || diffAssets.some((url) => !url.startsWith(rendererUrl))) {
    throw new Error(
      `Diff preview did not load a packaged loopback chunk: ${diffAssets.join(", ")}`,
    );
  }
  await send("Runtime.evaluate", {
    expression: `Array.from(document.querySelectorAll('.tool-entry summary'))
      .find((summary) => summary.textContent.includes('Inspect packaged synthetic diff')).click()`,
  });
  await until(async () => {
    const result = await send("Runtime.evaluate", {
      expression: "!document.querySelector('diffs-container')",
      returnByValue: true,
    });
    return result.result.value;
  }, "closed packaged structured diff");
  console.log("Verified closed/open/closed structured diff and lazy packaged preview chunk.");
  const beforeZoom = await send("Runtime.evaluate", {
    expression: `(() => {
      const bar = document.querySelector('.app-titlebar');
      const button = document.querySelector('.titlebar-controls button');
      const bounds = button.getBoundingClientRect();
      return {
        ratio: devicePixelRatio,
        width: innerWidth,
        drag: getComputedStyle(bar).getPropertyValue('-webkit-app-region'),
        buttonRegion: getComputedStyle(button).getPropertyValue('-webkit-app-region'),
        button: { left: bounds.left, top: bounds.top, height: bounds.height },
      };
    })()`,
    returnByValue: true,
  });
  const inspector = await until(async () => {
    const response = await fetch(`http://127.0.0.1:${inspectorPort}/json/list`);
    const targets = await response.json();
    return targets.find((item) => item.webSocketDebuggerUrl);
  }, "main-process inspector");
  inspectorSocket = new WebSocket(inspector.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    inspectorSocket.addEventListener("open", resolve, { once: true });
    inspectorSocket.addEventListener("error", reject, { once: true });
  });
  const evaluateMain = (id, expression) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Main-process request timed out")), 10000);
      const onMessage = ({ data }) => {
        const message = JSON.parse(data);
        if (message.id !== id) return;
        clearTimeout(timer);
        inspectorSocket.removeEventListener("message", onMessage);
        if (message.error || message.result?.exceptionDetails) {
          reject(new Error(`Main-process request failed: ${JSON.stringify(message)}`));
        } else {
          resolve(message.result.result.value);
        }
      };
      inspectorSocket.addEventListener("message", onMessage);
      inspectorSocket.send(
        JSON.stringify({
          id,
          method: "Runtime.evaluate",
          params: { expression, returnByValue: true },
        }),
      );
    });
  const nativeControls = await evaluateMain(
    1,
    `(() => {
      const electron = process.getBuiltinModule('module').createRequire(${JSON.stringify(path.join(resources, "package.json"))})('electron');
      const window = electron.BrowserWindow.getAllWindows().find(item => item.webContents.getURL() === ${JSON.stringify(page.url)});
      if (!window) throw new Error('Packaged renderer window not found');
      return window.getWindowButtonPosition();
    })()`,
  );
  const titlebar = beforeZoom.result.value;
  if (
    !nativeControls ||
    titlebar.drag !== "drag" ||
    titlebar.buttonRegion !== "no-drag" ||
    titlebar.button.left < nativeControls.x + 54 ||
    Math.abs(titlebar.button.top + titlebar.button.height / 2 - (nativeControls.y + 7)) > 8
  ) {
    throw new Error(
      `Native titlebar controls overlap or lose drag regions: ${JSON.stringify({ nativeControls, titlebar })}`,
    );
  }
  console.log("Verified native window-control alignment and titlebar drag regions.");
  const nativeZoom = await evaluateMain(
    2,
    `(() => {
      const electron = process.getBuiltinModule('module').createRequire(${JSON.stringify(path.join(resources, "package.json"))})('electron');
      const window = electron.BrowserWindow.getAllWindows().find(item => item.webContents.getURL() === ${JSON.stringify(page.url)});
      if (!window) throw new Error('Packaged renderer window not found');
      window.webContents.setZoomFactor(2);
      return window.webContents.getZoomFactor();
    })()`,
  );
  if (typeof nativeZoom !== "number" || Math.abs(nativeZoom - 2) > 0.001) {
    throw new Error(`Unexpected native zoom: ${nativeZoom}`);
  }
  const zoomed = await until(async () => {
    const result = await send("Runtime.evaluate", {
      expression: `(() => {
        const composer = document.querySelector('.composer-box')?.getBoundingClientRect();
        return {
          ratio: devicePixelRatio,
          width: innerWidth,
          height: innerHeight,
          scrollWidth: document.documentElement.scrollWidth,
          mounted: !!document.querySelector('#root')?.children.length,
          composer: composer && { left: composer.left, right: composer.right, bottom: composer.bottom },
          drawersClosed: document.querySelector('#workspace-navigation')?.hidden &&
            document.querySelector('#workspace-inspection')?.hidden,
        };
      })()`,
      returnByValue: true,
    });
    const value = result.result.value;
    return value?.mounted &&
      Math.abs(value.ratio / beforeZoom.result.value.ratio - 2) < 0.05 &&
      value.width < beforeZoom.result.value.width &&
      value.drawersClosed &&
      value.composer
      ? value
      : null;
  }, "native 200% zoom and renderer");
  if (
    zoomed.scrollWidth > zoomed.width ||
    zoomed.composer.left < 0 ||
    zoomed.composer.right > zoomed.width ||
    zoomed.composer.bottom > zoomed.height
  ) {
    throw new Error(`Native 200% zoom did not reflow within the window: ${JSON.stringify(zoomed)}`);
  }
  console.log(`Verified native 200% zoom: ${JSON.stringify(zoomed)}`);
  if (exceptions.length) {
    throw new Error(`Renderer exceptions: ${exceptions.join(", ")}`);
  }
  if ([...sockets].some((url) => !url.startsWith(`ws://127.0.0.1:${daemonPort}`))) {
    throw new Error(`Unexpected WebSocket destination: ${[...sockets].join(", ")}`);
  }
  console.log(
    `Verified packaged daemon ${health.serverId}, loopback renderer ${state.url}, preload bridge and WebSocket handshake.`,
  );
  await evaluateMain(
    3,
    `(() => {
      const electron = process.getBuiltinModule('module').createRequire(${JSON.stringify(path.join(resources, "package.json"))})('electron');
      setTimeout(() => electron.app.quit(), 200);
      return true;
    })()`,
  );
  socket.close();
  inspectorSocket.close();
  if (!exited) {
    await Promise.race([new Promise((resolve) => child.once("exit", resolve)), pause(15000)]);
  }
  if (!exited || child.exitCode !== 0) {
    throw new Error(`Packaged app did not quit cleanly: ${child.exitCode}\n${output}`);
  }
  let daemonStillRunning = false;
  try {
    await fetch(`http://127.0.0.1:${daemonPort}/api/health`, { signal: AbortSignal.timeout(2000) });
    daemonStillRunning = true;
  } catch {
    /* The listener should be closed after quit. */
  }
  if (daemonStillRunning) throw new Error("Packaged daemon is still listening after quit");
  console.log("Verified clean app quit and daemon shutdown.");
} finally {
  socket?.close();
  inspectorSocket?.close();
  if (!exited && child.pid) {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      /* Already exited */
    }
    await Promise.race([new Promise((resolve) => child.once("exit", resolve)), pause(3000)]);
    if (!exited) {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        /* already exited */
      }
    }
  }
  await rm(userData, { recursive: true, force: true });
}
