import { BrowserWindow, type IpcMainInvokeEvent, app, dialog, ipcMain, shell } from "electron";
import { isIPv6 } from "node:net";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type DaemonHandle, startDaemon } from "@echohello/server/exports";
import log from "electron-log/main";
import { LocalTerminals, WorkspaceAccess, editorName, openEditor } from "./local-tools.js";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const isDev = !app.isPackaged;
const MAX_TITLE_LENGTH = 250;

let daemonHandle: DaemonHandle | null = null;
let stoppingDaemon = false;
interface WindowTools {
  sessions: LocalTerminals;
  access: WorkspaceAccess;
  pending: Map<unknown, symbol>;
}
const tools = new Map<BrowserWindow, WindowTools>();
let shutdownComplete = false;

class DesktopRuntimeError extends Error {}

async function startPackagedDaemon(): Promise<string> {
  log.info("starting embedded Supaplane daemon");
  daemonHandle = await startDaemon({
    config: {
      daemonAuthToken: process.env.SUPAPLANE_AUTH_TOKEN?.trim()
        ? process.env.SUPAPLANE_AUTH_TOKEN
        : randomUUID(),
    },
    supaplaneHome: path.join(app.getPath("userData"), "supaplane-home"),
    webRoot: path.join(__dirname, "..", "..", "web", "dist"),
  });
  const { listenHost, listenPort } = daemonHandle.config;
  let host = listenHost;
  if (host === "0.0.0.0") host = "127.0.0.1";
  if (host === "::") host = "::1";
  return `http://${isIPv6(host) ? `[${host}]` : host}:${listenPort}`;
}

function createMainWindow(rendererUrl: string): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 800,
    minHeight: 500,
    backgroundColor: "#121212",
    title: "Supaplane",
    show: false,
    ...(process.platform === "darwin"
      ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: { x: 14, y: 17 } }
      : {}),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const contents = win.webContents;
  const sessions = new LocalTerminals((message) => {
    if (!contents.isDestroyed()) contents.send("supaplane:terminal.event", message);
  });
  const access = new WorkspaceAccess(async (folder, action) => {
    const { response } = await dialog.showMessageBox(win, {
      type: "warning",
      title: "Supaplane workspace access",
      message: `${action}?`,
      detail: `${folder}\n\nAllow this window to open editors and run shell commands starting in this folder until reload or close. Shell commands can access other files as your user.`,
      buttons: ["Deny", "Allow"],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    return response === 1;
  });
  const pending = new Map<unknown, symbol>();
  tools.set(win, { sessions, access, pending });
  function revoke(): void {
    access.revoke();
    pending.clear();
    sessions.dispose();
  }
  contents.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
    if (isMainFrame && !isSameDocument) revoke();
  });
  contents.on("did-navigate", revoke);
  contents.on("render-process-gone", revoke);
  contents.once("destroyed", async () => {
    revoke();
    await sessions.shutdown();
    tools.delete(win);
  });
  win.once("ready-to-show", () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (new URL(url).origin === new URL(rendererUrl).origin) return;
    event.preventDefault();
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
  });
  void win
    .loadURL(rendererUrl)
    .catch((err: unknown) => log.error("failed to load Supaplane:", err));

  if (isDev && process.env.SUPAPLANE_DESKTOP_DEVTOOLS === "1") {
    win.webContents.openDevTools({ mode: "detach" });
  }
}

function registerRendererHandlers(rendererUrl: string): void {
  const rendererOrigin = new URL(rendererUrl).origin;
  function localTools(event: IpcMainInvokeEvent): WindowTools {
    const local = tools.get(windowFor(event));
    if (
      !local ||
      stoppingDaemon ||
      !["127.0.0.1", "[::1]", "localhost"].includes(new URL(rendererOrigin).hostname)
    ) {
      throw new DesktopRuntimeError("Local desktop only.");
    }
    return local;
  }
  ipcMain.handle("supaplane:editor.open", (event, editor: unknown, cwd: unknown) => {
    const { access } = localTools(event);
    const name = editorName(editor);
    return access.run(cwd, `Open workspace in ${name}`, (folder) => {
      localTools(event);
      return openEditor(name, folder);
    });
  });
  ipcMain.handle(
    "supaplane:terminal.create",
    async (event, id: unknown, cwd: unknown, cols: unknown, rows: unknown) => {
      const { access, pending, sessions } = localTools(event);
      if (pending.has(id) || pending.size >= 8)
        throw new DesktopRuntimeError("Terminal request already pending or limit reached.");
      const token = Symbol();
      pending.set(id, token);
      try {
        await access.run(cwd, "Start a local terminal", (folder) => {
          localTools(event);
          if (pending.get(id) === token) sessions.create(id, folder, cols, rows);
        });
      } finally {
        if (pending.get(id) === token) pending.delete(id);
      }
    },
  );
  ipcMain.handle(
    "supaplane:terminal.write",
    (event, ...args: Parameters<LocalTerminals["write"]>) =>
      localTools(event).sessions.write(...args),
  );
  ipcMain.handle(
    "supaplane:terminal.resize",
    (event, ...args: Parameters<LocalTerminals["resize"]>) =>
      localTools(event).sessions.resize(...args),
  );
  ipcMain.handle(
    "supaplane:terminal.ack",
    (event, ...args: Parameters<LocalTerminals["acknowledge"]>) =>
      localTools(event).sessions.acknowledge(...args),
  );
  ipcMain.handle("supaplane:terminal.close", (event, id: unknown) => {
    const { pending, sessions } = localTools(event);
    pending.delete(id);
    sessions.close(id);
  });
  const endpoint = new URL("/ws", rendererUrl);
  endpoint.protocol = "ws:";

  function windowFor(event: IpcMainInvokeEvent): BrowserWindow {
    const window = BrowserWindow.fromWebContents(event.sender);
    const frame = event.senderFrame;
    if (
      !window ||
      !tools.has(window) ||
      window.isDestroyed() ||
      !frame ||
      frame !== event.sender.mainFrame ||
      !frame.url ||
      new URL(frame.url).origin !== rendererOrigin
    ) {
      throw new DesktopRuntimeError(
        "This request must come from the Supaplane window's main frame.",
      );
    }
    return window;
  }

  ipcMain.handle("supaplane:daemon.connection", (event) => {
    windowFor(event);
    const authToken =
      daemonHandle?.config.daemonAuthToken ??
      (isDev ? process.env.SUPAPLANE_AUTH_TOKEN : undefined);
    return { endpoint: endpoint.href, ...(authToken ? { authToken } : {}) };
  });

  ipcMain.handle("supaplane:directory.select", async (event) => {
    const result = await dialog.showOpenDialog(windowFor(event), {
      title: "Open a workspace",
      properties: ["openDirectory"],
    });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });

  ipcMain.handle("supaplane:window.setTitle", (event, title: unknown) => {
    const window = windowFor(event);
    if (typeof title === "string") window.setTitle(title.slice(0, MAX_TITLE_LENGTH));
  });
}

async function startDesktop(): Promise<void> {
  try {
    await app.whenReady();
    const webPort = process.env.VITE_PORT ?? process.env.SUPAPLANE_WEB_PORT ?? "5179";
    const rendererUrl = isDev ? `http://127.0.0.1:${webPort}` : await startPackagedDaemon();

    registerRendererHandlers(rendererUrl);
    createMainWindow(rendererUrl);
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow(rendererUrl);
      }
    });
  } catch (err) {
    log.error("failed to start Supaplane:", err);
    app.quit();
  }
}

void startDesktop();

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("before-quit", async (event) => {
  if (shutdownComplete) return;
  event.preventDefault();
  if (stoppingDaemon) return;
  stoppingDaemon = true;
  try {
    await Promise.all(
      Array.from(tools.values(), ({ access, sessions }) => {
        access.revoke();
        return sessions.shutdown();
      }),
    );
    await daemonHandle?.stop();
  } catch (err) {
    log.error("failed to stop Supaplane daemon:", err);
  } finally {
    daemonHandle = null;
    shutdownComplete = true;
    app.quit();
  }
});
