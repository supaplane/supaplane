import { contextBridge, ipcRenderer } from "electron";
import type { SupaplaneDesktopBridge } from "../../web/src/desktop-bridge.js";

const api: SupaplaneDesktopBridge = {
  getConnectionInfo: () => ipcRenderer.invoke("supaplane:daemon.connection"),
  selectDirectory: () => ipcRenderer.invoke("supaplane:directory.select"),
  setWindowTitle: (title) => ipcRenderer.invoke("supaplane:window.setTitle", title),
  platform: process.platform,
};

contextBridge.exposeInMainWorld("supaplaneDesktop", api);
