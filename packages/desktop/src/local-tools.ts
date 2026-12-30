import { execFile, spawn } from "node:child_process";
import { existsSync, realpathSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { userInfo } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { IPty } from "node-pty";
import type * as NodePty from "node-pty";
import type { DesktopEditor, TerminalEvent } from "../../web/src/desktop-bridge.js";

class LocalToolError extends Error {}
const MAX_PENDING = 256 * 1024;
const MAX_INPUT = 65536;
const MAX_COLS = 1000;
const MAX_ROWS = 500;
const MAX_SESSIONS = 8;
const MAX_PATH = 4096;

function directory(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length > MAX_PATH ||
    /[\p{Cc}\p{Bidi_Control}\u2028\u2029]/u.test(value) ||
    !path.isAbsolute(value) ||
    (process.platform === "win32" && !/^[a-z]:[\\/]/i.test(value)) ||
    !statSync(value, { throwIfNoEntry: false })?.isDirectory()
  ) {
    throw new LocalToolError("Choose a local workspace directory.");
  }
  return value;
}

function workspace(value: unknown): { folder: string; identity: string } {
  const folder = directory(realpathSync.native(directory(value)));
  const info = statSync(folder, { bigint: true });
  return { folder, identity: `${info.dev}:${info.ino}` };
}

export class WorkspaceAccess {
  private readonly grants = new Map<string, string>();
  private generation = 0;
  private pending: Promise<boolean> | undefined;
  private pendingFolder = "";

  constructor(private readonly confirm: (folder: string, action: string) => Promise<boolean>) {}

  revoke(): void {
    this.generation += 1;
    this.grants.clear();
    this.pending = undefined;
  }

  async run(
    cwd: unknown,
    action: string,
    launch: (folder: string) => void | Promise<void>,
  ): Promise<void> {
    const { folder, identity } = workspace(cwd);
    const generation = this.generation;
    if (this.grants.get(folder) !== identity) {
      const target = JSON.stringify([folder, identity]);
      if (this.pending && this.pendingFolder !== target) {
        throw new LocalToolError("Finish the current workspace permission request first.");
      }
      this.pendingFolder = target;
      const request = (this.pending ??= this.confirm(folder, action));
      try {
        const allowed = await request;
        if (generation !== this.generation)
          throw new LocalToolError("Workspace permission expired. Try again.");
        if (!allowed)
          throw new LocalToolError(
            "Workspace access denied. Try again and choose Allow to use the terminal or editor.",
          );
        const current = workspace(cwd);
        if (current.folder !== folder || current.identity !== identity) {
          throw new LocalToolError("Workspace changed while awaiting permission. Try again.");
        }
        this.grants.set(folder, identity);
      } finally {
        if (this.pending === request) this.pending = undefined;
      }
    }
    await launch(folder);
  }
}

const EDITORS = {
  zed: ["dev.zed.Zed", "zed", "Zed/Zed.exe"],
  vscode: ["com.microsoft.VSCode", "code", "Microsoft VS Code/Code.exe"],
  cursor: ["com.todesktop.230313mzl4w4u92", "cursor", "cursor/Cursor.exe"],
  windsurf: ["com.exafunction.windsurf", "windsurf", "Windsurf/Windsurf.exe"],
  sublime: ["com.sublimetext.4", "subl", "Sublime Text/sublime_text.exe"],
} as const satisfies Record<DesktopEditor, readonly string[]>;

export function editorName(editor: unknown): DesktopEditor {
  if (typeof editor !== "string" || !Object.hasOwn(EDITORS, editor)) {
    throw new LocalToolError("Unknown editor.");
  }
  return editor as DesktopEditor;
}

export function editorCommand(editor: unknown, cwd: unknown): { file: string; args: string[] } {
  const [bundle, linux, windows] = EDITORS[editorName(editor)];
  const folder = directory(cwd);
  if (process.platform === "darwin") return { file: "/usr/bin/open", args: ["-b", bundle, folder] };
  const candidates =
    process.platform === "win32"
      ? [
          process.env.ProgramFiles,
          process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Programs"),
        ].flatMap((root) => (root && path.isAbsolute(root) ? [path.join(root, windows)] : []))
      : [
          "/usr/bin",
          "/usr/local/bin",
          "/snap/bin",
          path.join(userInfo().homedir, ".local/bin"),
        ].map((root) => path.join(root, linux));
  const file = candidates.find((candidate) => existsSync(candidate));
  if (!file) throw new LocalToolError("Editor installation not found.");
  return { file, args: [folder] };
}

export async function openEditor(editor: unknown, cwd: unknown): Promise<void> {
  const { file, args } = editorCommand(editor, cwd);
  if (process.platform === "darwin") {
    await promisify(execFile)(file, args, { timeout: 10000 });
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const child = spawn(file, args, { detached: true, stdio: "ignore", shell: false });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

function dimension(value: unknown, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > max) {
    throw new LocalToolError("Invalid terminal dimensions.");
  }
  return value;
}

function terminalId(id: unknown): string {
  if (typeof id !== "string" || !/^[a-f0-9-]{36}$/i.test(id))
    throw new LocalToolError("Invalid terminal id.");
  return id;
}

const requireNative = createRequire(import.meta.url);
const TERMINATE_MS = 500;
const FORCE_MS = 1500;
const SHUTDOWN_MS = 2000;
interface Session {
  pty: IPty;
  pending: number;
  closing?: NodeJS.Timeout[];
}

export class LocalTerminals {
  private readonly sessions = new Map<string, Session>();
  private readonly drained = new Set<() => void>();

  constructor(private readonly send: (message: TerminalEvent) => void) {}

  create(key: unknown, cwd: unknown, cols: unknown, rows: unknown): void {
    const id = terminalId(key);
    if (this.sessions.size >= MAX_SESSIONS || this.sessions.has(id))
      throw new LocalToolError("Terminal limit reached.");
    const folder = directory(cwd);
    const width = dimension(cols, MAX_COLS);
    const height = dimension(rows, MAX_ROWS);
    const windows = process.platform === "win32";
    const shell = windows
      ? path.win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "cmd.exe")
      : userInfo().shell || "/bin/sh";
    const env = Object.fromEntries(
      Object.entries(process.env).filter(
        ([name]) => !/^(ELECTRON_|SUPAPLANE_|NODE_OPTIONS$|NODE_CHANNEL_FD$)/i.test(name),
      ),
    );
    const native: typeof NodePty = requireNative("node-pty");
    const pty = native.spawn(shell, windows ? ["/d"] : ["-l"], {
      cwd: folder,
      cols: width,
      rows: height,
      name: "xterm-256color",
      env,
    });
    const session: Session = { pty, pending: 0 };
    this.sessions.set(id, session);
    pty.onData((data) => {
      if (this.sessions.get(id) !== session || session.closing) return;
      session.pending += data.length;
      if (session.pending >= MAX_PENDING) pty.pause();
      this.send({ id, data });
    });
    pty.onExit(({ exitCode }) => {
      if (this.sessions.get(id) !== session) return;
      this.sessions.delete(id);
      if (!this.sessions.size) for (const notify of this.drained) notify();
      if (session.closing) {
        for (const timer of session.closing) clearTimeout(timer);
      } else this.send({ id, exitCode });
    });
  }

  acknowledge(id: unknown, length: unknown): void {
    const session = this.sessions.get(terminalId(id));
    if (!session || session.closing) return;
    const previous = session.pending;
    session.pending -= dimension(length, previous);
    if (previous >= MAX_PENDING && session.pending < MAX_PENDING) session.pty.resume();
  }

  write(id: unknown, data: unknown): void {
    if (typeof data !== "string" || data.length > MAX_INPUT)
      throw new LocalToolError("Invalid terminal input.");
    const session = this.sessions.get(terminalId(id));
    if (session && !session.closing) session.pty.write(data);
  }

  resize(id: unknown, cols: unknown, rows: unknown): void {
    const session = this.sessions.get(terminalId(id));
    if (session && !session.closing)
      session.pty.resize(dimension(cols, MAX_COLS), dimension(rows, MAX_ROWS));
  }

  close(key: unknown): void {
    const id = terminalId(key);
    const session = this.sessions.get(id);
    if (!session || session.closing) return;
    const pid = session.pty.pid;
    const signal = (name?: string): void => {
      if (this.sessions.get(id) !== session || pid <= 0 || session.pty.pid !== pid) return;
      session.pty.kill(name);
    };
    session.closing =
      process.platform === "win32"
        ? []
        : [
            setTimeout(() => signal("SIGTERM"), TERMINATE_MS),
            setTimeout(() => signal("SIGKILL"), FORCE_MS),
          ];
    if (session.pending >= MAX_PENDING) session.pty.resume();
    signal();
  }

  dispose(): void {
    for (const id of this.sessions.keys()) this.close(id);
  }

  async shutdown(): Promise<void> {
    this.dispose();
    if (!this.sessions.size) return;
    await new Promise<void>((resolve) => {
      const finish = (): void => {
        clearTimeout(timer);
        this.drained.delete(finish);
        resolve();
      };
      const timer = setTimeout(finish, SHUTDOWN_MS);
      this.drained.add(finish);
    });
  }
}
