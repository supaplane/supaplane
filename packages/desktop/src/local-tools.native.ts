import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { editorCommand, LocalTerminals, openEditor, WorkspaceAccess } from "./local-tools.js";

// Redirect only Launch Services. The fixture still runs through Node's real execFile.
const launcher = vi.hoisted(() => ({ executable: "" }));
vi.mock("node:child_process", async (original) => {
  const child = await original<typeof import("node:child_process")>();
  return {
    ...child,
    execFile(file: string, ...args: unknown[]) {
      if (file !== "/usr/bin/open" || !launcher.executable) {
        throw new TypeError(`Unexpected editor launcher: ${file}`);
      }
      return Reflect.apply(child.execFile, child, [launcher.executable, ...args]);
    },
  };
});

vi.mock("node:os", async (original) => {
  const os = await original<typeof import("node:os")>();
  return { ...os, userInfo: () => ({ ...os.userInfo(), shell: "/bin/sh" }) };
});

describe("local desktop tools", () => {
  it("shares a canonical grant only within the current window and document", async () => {
    const confirm = vi.fn<() => Promise<boolean>>().mockResolvedValue(true);
    const first = new WorkspaceAccess(confirm);
    const second = new WorkspaceAccess(confirm);
    const launch = vi.fn<() => void>();
    const cwd = process.cwd();
    await Promise.all([
      first.run(cwd, "terminal", launch),
      first.run(realpathSync(cwd), "editor", launch),
    ]);
    await first.run(cwd, "editor", launch);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith(realpathSync(cwd), "terminal");
    expect(launch).toHaveBeenCalledWith(realpathSync(cwd));
    await first.run(path.dirname(cwd), "terminal", launch);
    await second.run(cwd, "terminal", launch);
    first.revoke();
    await first.run(cwd, "terminal", launch);
    expect(confirm).toHaveBeenCalledTimes(4);
  });

  it("blocks denied requests and late dialog responses after reload", async () => {
    const confirm = vi.fn<() => Promise<boolean>>();
    confirm.mockResolvedValueOnce(false);
    confirm.mockResolvedValue(true);
    const access = new WorkspaceAccess(confirm);
    const launch = vi.fn<() => void>();
    await expect(access.run(process.cwd(), "editor", launch)).rejects.toThrow("access denied");
    const pending = access.run(process.cwd(), "terminal", launch);
    access.revoke();
    await expect(pending).rejects.toThrow("permission expired");
    expect(launch).not.toHaveBeenCalled();
    await access.run(process.cwd(), "terminal", launch);
    expect(confirm).toHaveBeenCalledTimes(3);
  });

  it.runIf(process.platform !== "win32")(
    "rejects a workspace symlink retargeted during approval",
    async () => {
      const root = mkdtempSync(path.join(tmpdir(), "consent-"));
      const link = path.join(root, "alias");
      try {
        symlinkSync(process.cwd(), link);
        const launch = vi.fn<() => void>();
        const access = new WorkspaceAccess(async () => true);
        const pending = access.run(link, "terminal", launch);
        unlinkSync(link);
        symlinkSync(root, link);
        await expect(pending).rejects.toThrow("Workspace changed");
        expect(launch).not.toHaveBeenCalled();
      } finally {
        rmSync(root, { recursive: true });
      }
    },
  );

  it("rejects untrusted paths and executable names", () => {
    for (const value of ["__proto__", "constructor", "/bin/sh", "zed --help", null]) {
      expect(() => editorCommand(value, process.cwd())).toThrow("Unknown editor");
    }
    for (const value of ["relative", ".", "/\0", import.meta.filename, null]) {
      expect(() => editorCommand("vscode", value)).toThrow("workspace directory");
    }
  });

  it.runIf(process.platform === "darwin")(
    "keeps shell metacharacters in a single folder argument",
    () => {
      const folder = mkdtempSync(path.join(tmpdir(), "Project; $(pwd) "));
      try {
        expect(editorCommand("zed", folder)).toEqual({
          file: "/usr/bin/open",
          args: ["-b", "dev.zed.Zed", folder],
        });
      } finally {
        rmSync(folder, { recursive: true });
      }
    },
  );

  describe.runIf(process.platform !== "win32")("macOS editor executable", () => {
    it.each([
      ["zed", "dev.zed.Zed"],
      ["vscode", "com.microsoft.VSCode"],
      ["cursor", "com.todesktop.230313mzl4w4u92"],
      ["windsurf", "com.exafunction.windsurf"],
      ["sublime", "com.sublimetext.4"],
    ])("passes %s and the exact folder to open and propagates failure", async (editor, bundle) => {
      const root = mkdtempSync(path.join(tmpdir(), "editor fixture-"));
      const folder = path.join(root, "Project; $(pwd) 'quoted'");
      const output = path.join(root, "arguments");
      try {
        mkdirSync(folder);
        launcher.executable = path.join(root, "open");
        vi.stubGlobal("process", Object.create(process, { platform: { value: "darwin" } }));
        writeFileSync(
          launcher.executable,
          `#!/bin/sh
printf '%s\\n' "$@" > "\${0%/*}/arguments"
`,
          { mode: 0o700 },
        );
        await openEditor(editor, folder);
        expect(readFileSync(output, "utf8")).toBe(`-b\n${bundle}\n${folder}\n`);
        writeFileSync(launcher.executable, "#!/bin/sh\nexit 1\n");
        await expect(openEditor(editor, folder)).rejects.toMatchObject({ code: 1 });
        unlinkSync(launcher.executable);
        await expect(openEditor(editor, folder)).rejects.toMatchObject({ code: "ENOENT" });
      } finally {
        vi.unstubAllGlobals();
        launcher.executable = "";
        rmSync(root, { recursive: true });
      }
    });
  });

  it("validates terminal IPC before spawning", () => {
    const sessions = new LocalTerminals(vi.fn<() => void>());
    const id = randomUUID();
    expect(() => sessions.create("bad", process.cwd(), 80, 24)).toThrow("terminal id");
    expect(() => sessions.create(id, "../", 80, 24)).toThrow("workspace directory");
    for (const width of [0, -1, 1.5, NaN, "80", 50000]) {
      expect(() => sessions.create(id, process.cwd(), width, 24)).toThrow("dimensions");
    }
    expect(() => sessions.write(id, "x".repeat(65537))).toThrow("input");
    expect(() => sessions.write(id, {})).toThrow("input");
  });

  it.runIf(process.platform !== "win32")(
    "runs a real PTY, isolates windows, resizes and releases sessions",
    async () => {
      const id = randomUUID();
      let output = "";
      let status: number | undefined;
      const sessions = new LocalTerminals((message) => {
        if ("exitCode" in message) status = message.exitCode;
        else {
          output += message.data;
          sessions.acknowledge(id, message.data.length);
        }
      });
      const other = new LocalTerminals(vi.fn<() => void>());
      try {
        sessions.create(id, process.cwd(), 80, 24);
        expect(() => sessions.create(id, process.cwd(), 80, 24)).toThrow("limit");
        expect(() => sessions.acknowledge(id, 1000000)).toThrow();
        other.write(id, "exit 99\r");
        other.close(id);
        sessions.resize(id, 92, 30);
        sessions.write(id, "pwd; stty size; exit 7\r");
        await vi.waitFor(() => expect(status).toBe(7), { timeout: 3000 });
        expect(output).toContain(process.cwd());
        expect(output).toContain("30 92");
        sessions.create(id, process.cwd(), 80, 24);
        sessions.dispose();
        expect(() => sessions.create(id, process.cwd(), 80, 24)).toThrow("limit");
        await sessions.shutdown();
        sessions.create(id, process.cwd(), 80, 24);
      } finally {
        await sessions.shutdown();
      }
    },
  );
  it.runIf(process.platform !== "win32")(
    "escalates only the closing shell and waits for exit",
    async () => {
      const id = randomUUID();
      const other = randomUUID();
      let output = "";
      const sessions = new LocalTerminals((message) => {
        if ("data" in message) output += message.data;
      });
      try {
        sessions.create(id, process.cwd(), 80, 24);
        sessions.create(other, process.cwd(), 80, 24);
        sessions.write(id, "trap '' HUP TERM; echo ready-$((6*7))\r");
        await vi.waitFor(() => expect(output).toContain("ready-42"));
        sessions.close(id);
        sessions.close(id);
        sessions.write(id, "exit 1\r");
        expect(() => sessions.create(id, process.cwd(), 80, 24)).toThrow("limit");
        await vi.waitFor(() => sessions.create(id, process.cwd(), 80, 24), { timeout: 3000 });
        sessions.write(other, "echo alive-$((7*7))\r");
        await vi.waitFor(() => expect(output).toContain("alive-49"));
      } finally {
        await sessions.shutdown();
      }
    },
    8000,
  );
});
