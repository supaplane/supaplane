export interface DesktopConnectionInfo {
  endpoint: string;
  authToken?: string;
}

export type DesktopEditor = "zed" | "vscode" | "cursor" | "windsurf" | "sublime";
export type TerminalEvent = { id: string } & ({ data: string } | { exitCode: number });

export interface SupaplaneDesktopBridge {
  openEditor(editor: DesktopEditor, cwd: string): Promise<void>;
  terminal: {
    create(id: string, cwd: string, cols: number, rows: number): Promise<void>;
    write(id: string, data: string): Promise<void>;
    resize(id: string, cols: number, rows: number): Promise<void>;
    acknowledge(id: string, length: number): Promise<void>;
    close(id: string): Promise<void>;
    subscribe(listener: (event: TerminalEvent) => void): () => void;
  };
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
