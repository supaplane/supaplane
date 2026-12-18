import { BrowserWindow, type IpcMainInvokeEvent, app, dialog, ipcMain, shell } from "electron";
import { isIPv6 } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type DaemonHandle, startDaemon } from "@echohello/server/exports";
import log from "electron-log/main";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const isDev = !app.isPackaged;
const MAX_TITLE_LENGTH = 250;

let daemonHandle: DaemonHandle | null = null;
let stoppingDaemon = false;

class DesktopRuntimeError extends Error {}

async function startPackagedDaemon(): Promise<string> {
  log.info("starting embedded Supaplane daemon");
  daemonHandle = await startDaemon({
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
      preload: path.join(__dirname, "preload.mjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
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
  const endpoint = new URL("/ws", rendererUrl);
  endpoint.protocol = "ws:";

  function windowFor(event: IpcMainInvokeEvent): BrowserWindow {
    const window = BrowserWindow.fromWebContents(event.sender);
    const frame = event.senderFrame;
    if (
      !window ||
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
    const authToken = daemonHandle?.config.daemonAuthToken;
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
  if (!daemonHandle) return;
  event.preventDefault();
  if (stoppingDaemon) return;
  stoppingDaemon = true;
  try {
    await daemonHandle.stop();
  } catch (err) {
    log.error("failed to stop Supaplane daemon:", err);
  } finally {
    daemonHandle = null;
    app.quit();
  }
});
