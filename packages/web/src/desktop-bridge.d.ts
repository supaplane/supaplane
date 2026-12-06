export interface DesktopConnectionInfo {
  endpoint: string;
  authToken?: string;
}

export interface SupaplaneDesktopBridge {
  getConnectionInfo(): Promise<DesktopConnectionInfo>;
  selectDirectory(): Promise<string | null>;
  setWindowTitle(title: string): Promise<void>;
  platform: string;
}

declare global {
  interface Window {
    supaplaneDesktop?: SupaplaneDesktopBridge;
  }
}
