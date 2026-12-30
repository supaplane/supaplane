import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { devNull } from "node:os";
import { resolve, relative, isAbsolute } from "node:path";
import { promisify } from "node:util";
import { SupaplaneError, type WorkspaceChanges } from "@echohello/protocol";

const run = promisify(execFile);
const MAX_FILES = 300;
const MAX_BYTES = 131_072;
const MAX_LINES = 1500;
type Change = WorkspaceChanges["files"][number];

async function git(cwd: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await run(
      "git",
      ["--no-optional-locks", "--literal-pathspecs", "-c", "core.fsmonitor=false", ...args],
      {
        cwd,
        env: { ...process.env, GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0" },
        timeout: 3500,
        maxBuffer: 1_048_576,
        encoding: "utf8",
      },
    );
    return stdout;
  } catch (error) {
    const tooLarge =
      error instanceof Error &&
      "code" in error &&
      error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER";
    throw new SupaplaneError({
      code: "provider_unavailable",
      message: tooLarge
        ? "Git output exceeds the inspection limit."
        : "Cannot read Git changes. Check that this workspace is a Git worktree.",
    });
  }
}

function limitPreview(patch: string): string {
  const prefix = patch.slice(0, MAX_BYTES).split("\n", MAX_LINES).join("\n");
  return prefix.length < patch.length ? `${prefix}\n… Preview truncated` : patch;
}

function trackedChange(record: string): Change {
  const first = record.indexOf("\t");
  const second = record.indexOf("\t", first + 1);
  const count = (value: string): number | null => (value === "-" ? null : Number(value));
  return {
    path: record.slice(second + 1),
    untracked: false,
    additions: count(record.slice(0, first)),
    deletions: count(record.slice(first + 1, second)),
  };
}

async function readNewFile(root: string, path: string): Promise<string | null> {
  try {
    const file = resolve(root, path);
    const local = relative(root, file);
    if (isAbsolute(local) || local.split(/[\\/]/)[0] === ".." || (await realpath(file)) !== file) {
      return null;
    }
    const handle = await open(
      file,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > MAX_BYTES) return null;
      const bytes = Buffer.alloc(stat.size);
      const { bytesRead } = await handle.read(bytes);
      if (bytesRead !== stat.size || bytes.includes(0)) return null;
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

export async function inspectChanges(cwd: string, selected?: string): Promise<WorkspaceChanges> {
  const head = (await git(cwd, ["rev-parse", "--revs-only", "HEAD"])).trim();
  // An unborn branch has no commit. Hash the empty tree without writing an object.
  const base = head || (await git(cwd, ["hash-object", "-t", "tree", devNull])).trim();
  const diff = [
    "diff",
    "--relative",
    "--no-renames",
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
  ];
  const [stats, others] = await Promise.all([
    git(cwd, [...diff, "--numstat", "-z", base, "--", "."]),
    git(cwd, ["ls-files", "--others", "--exclude-standard", "-z", "--", "."]),
  ]);
  const tracked = stats.split("\0").filter(Boolean);
  const untracked = others.split("\0").filter(Boolean);
  const files = tracked.slice(0, MAX_FILES).map(trackedChange);
  let preview: WorkspaceChanges["preview"] = null;
  const root = await realpath(cwd);
  for (const path of untracked.slice(0, MAX_FILES - files.length)) {
    const text = await readNewFile(root, path);
    const lines = text ? text.replace(/\n$/, "").split("\n") : [];
    files.push({
      path,
      untracked: true,
      additions: text === null ? null : lines.length,
      deletions: 0,
    });
    if (path === selected && text !== null) {
      preview = {
        path,
        diff: limitPreview(lines.map((line) => `+${line}`).join("\n") || "Empty file"),
      };
    }
  }
  // Only literal paths from Git's current, workspace-relative listing may be previewed.
  if (selected && files.some((file) => !file.untracked && file.path === selected)) {
    try {
      const patch = await git(cwd, [...diff, base, "--", selected]);
      preview = { path: selected, diff: limitPreview(patch) };
    } catch {
      preview = { path: selected, diff: "Diff unavailable or too large to preview." };
    }
  }
  return { files, preview, truncated: tracked.length + untracked.length > files.length };
}
