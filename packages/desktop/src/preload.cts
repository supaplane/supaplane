import type * as ElectronAPI from "electron";
import type { SupaplaneDesktopBridge, TerminalEvent } from "../../web/src/desktop-bridge.js";

// Sandboxed preloads only have Electron's restricted CommonJS loader.
const { contextBridge, ipcRenderer }: typeof ElectronAPI = require("electron");

const api: SupaplaneDesktopBridge = {
  openEditor: (editor, cwd) => ipcRenderer.invoke("supaplane:editor.open", editor, cwd),
  terminal: {
    create: (id, cwd, cols, rows) =>
      ipcRenderer.invoke("supaplane:terminal.create", id, cwd, cols, rows),
    write: (id, data) => ipcRenderer.invoke("supaplane:terminal.write", id, data),
    resize: (id, cols, rows) => ipcRenderer.invoke("supaplane:terminal.resize", id, cols, rows),
    acknowledge: (id, length) => ipcRenderer.invoke("supaplane:terminal.ack", id, length),
    close: (id) => ipcRenderer.invoke("supaplane:terminal.close", id),
    subscribe(listener) {
      const receive = (_event: Electron.IpcRendererEvent, message: TerminalEvent) =>
        listener(message);
      ipcRenderer.on("supaplane:terminal.event", receive);
      return () => {
        ipcRenderer.removeListener("supaplane:terminal.event", receive);
      };
    },
  },
  getConnectionInfo: () => ipcRenderer.invoke("supaplane:daemon.connection"),
  selectDirectory: () => ipcRenderer.invoke("supaplane:directory.select"),
  setWindowTitle: (title) => ipcRenderer.invoke("supaplane:window.setTitle", title),
  platform: process.platform,
};

if (process.isMainFrame) contextBridge.exposeInMainWorld("supaplaneDesktop", api);
