import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve } from "node:path";

import type { Logger } from "pino";
import { DaemonError, type WorkspaceState } from "@echohello/protocol";

import { resolveSupaplaneHome } from "../paths.js";
import { sanitizedSessionEnv } from "./agent/session-policy-gate.js";
import type { ProjectRegistry } from "./project-registry.js";

export interface CheckoutTarget {
  kind: "branch" | "worktree" | "pr";
  name?: string;
  number?: number;
}

export interface WorktreeInfo {
  path: string;
  branch: string | null;
  bare: boolean;
}

export interface WorktreeServiceOptions {
  workspaces: ProjectRegistry;
  supaplaneHome?: string;
  logger: Logger;
}

export interface CreateManagedWorktreeArgs {
  projectId: string;
  repoCwd: string;
  slug: string;
  branch: string;
  baseRef?: string;
  parentWorkspaceId?: string;
}

export interface ManagedWorktreeResult {
  workspace: WorkspaceState;
  worktreePath: string;
  branch: string;
  baseRef: string;
  headCommit: string;
  /** True when this call created the branch, so rollback may delete it. */
  branchCreated: boolean;
}

export interface CreateDetachedSnapshotArgs {
  projectId: string;
  repoCwd: string;
  slug: string;
  commitRef: string;
  parentWorkspaceId?: string;
}

export interface DetachedSnapshotResult {
  workspace: WorkspaceState;
  worktreePath: string;
  commitSha: string;
}

export interface RemoveManagedWorktreeArgs {
  projectId: string;
  repoCwd: string;
  worktreePath: string;
  workspaceId?: string;
  deleteBranch?: string;
  force?: boolean;
}

export interface DiffInspectionResult {
  statusPorcelain: string;
  diffStat: string;
  changedFiles: string[];
  headCommit: string | null;
}

/**
 * Git checkout and managed worktree operations backing `git.checkout` and
 * project coordination. Shells out to the user's `git` binary; never manages
 * credentials.
 */
export class WorktreeService {
  readonly #workspaces: ProjectRegistry;
  readonly #supaplaneHome: string;
  readonly #logger: Logger;

  constructor(options: WorktreeServiceOptions) {
    this.#workspaces = options.workspaces;
    this.#supaplaneHome = options.supaplaneHome ?? resolveSupaplaneHome();
    this.#logger = options.logger.child({ module: "worktree-service" });
  }

  /** Root directory holding daemon-managed worktrees for a project. */
  managedRootForProject(projectId: string): string {
    return resolve(this.#supaplaneHome, "worktrees", sanitizeSegment(projectId));
  }

  /**
   * Apply a checkout target to a workspace. Returns the affected workspace
   * states (the refreshed workspace for branch/pr, or the refreshed workspace
   * plus the new worktree workspace for worktree targets).
   */
  async checkout(workspaceId: string, target: CheckoutTarget): Promise<WorkspaceState[]> {
    const workspace = this.#workspaces.get(workspaceId);
    if (workspace === undefined) {
      throw new DaemonError({ code: "not_found", message: `Unknown workspace: ${workspaceId}` });
    }
    switch (target.kind) {
      case "branch": {
        const name = requireName(target);
        await git(workspace.cwd, ["checkout", name]);
        return [await this.#refreshWithBranch(workspaceId)];
      }
      case "pr": {
        const number = target.number;
        if (number === undefined) {
          throw new DaemonError({ code: "bad_request", message: "pr target requires a number" });
        }
        const branch = `pr-${number}`;
        await git(workspace.cwd, ["fetch", "origin", `pull/${number}/head:${branch}`]);
        await git(workspace.cwd, ["checkout", branch]);
        return [await this.#refreshWithBranch(workspaceId)];
      }
      case "worktree": {
        const name = requireName(target);
        const path = defaultWorktreePath(workspace.cwd, name);
        await git(workspace.cwd, ["worktree", "add", path, name]);
        const created = this.#workspaces.open(path);
        return [await this.#refreshWithBranch(workspaceId), created];
      }
      default: {
        const unexpected: never = target.kind;
        return unexpected;
      }
    }
  }

  async listWorktrees(workspaceId: string): Promise<WorktreeInfo[]> {
    const workspace = this.#workspaces.get(workspaceId);
    if (workspace === undefined) {
      throw new DaemonError({ code: "not_found", message: `Unknown workspace: ${workspaceId}` });
    }
    const { stdout } = await git(workspace.cwd, ["worktree", "list", "--porcelain", "-z"]);
    return parseWorktreeList(stdout);
  }

  /** Validate a git branch name via `git check-ref-format --branch`. */
  async validateBranchName(branch: string, cwd?: string): Promise<void> {
    const trimmed = branch.trim();
    if (trimmed.length === 0 || trimmed !== branch || trimmed.startsWith("-")) {
      throw new DaemonError({
        code: "bad_request",
        message: `Invalid git branch name: ${branch}`,
      });
    }
    try {
      await runGitRaw(cwd, ["check-ref-format", "--branch", trimmed]);
    } catch (err) {
      throw new DaemonError({
        code: "bad_request",
        message: `Invalid git branch name: ${branch}`,
        cause: err,
      });
    }
  }

  /**
   * Create a daemon-managed worker worktree under
   * `<supaplaneHome>/worktrees/<projectId>/<slug>`.
   */
  async createManagedWorktree(args: CreateManagedWorktreeArgs): Promise<ManagedWorktreeResult> {
    await this.validateBranchName(args.branch, args.repoCwd);
    const baseRef = args.baseRef ?? "HEAD";
    if (baseRef.startsWith("-")) {
      throw new DaemonError({ code: "bad_request", message: `Invalid base ref: ${baseRef}` });
    }

    const worktreePath = this.#confinedWorktreePath(args.projectId, args.slug);
    await mkdir(dirname(worktreePath), { recursive: true, mode: 0o700 });

    const branchExists = await this.#localBranchExists(args.repoCwd, args.branch);
    if (branchExists) {
      await git(args.repoCwd, ["worktree", "add", "--", worktreePath, args.branch]);
    } else {
      await git(args.repoCwd, ["worktree", "add", "-b", args.branch, "--", worktreePath, baseRef]);
    }

    const headCommit = await this.revParseHead(worktreePath);
    const workspace = this.#workspaces.open(worktreePath, {
      projectId: args.projectId,
      ...(args.parentWorkspaceId !== undefined
        ? { parentWorkspaceId: args.parentWorkspaceId }
        : {}),
      kind: "worktree",
      managedByDaemon: true,
      branch: args.branch,
    });

    return {
      workspace,
      worktreePath,
      branch: args.branch,
      baseRef,
      headCommit,
      branchCreated: !branchExists,
    };
  }

  /**
   * Create a detached-HEAD snapshot worktree for a read-only reviewer session
   * so reviews never mutate or collide with the worker's live checkout.
   */
  async createDetachedSnapshotWorktree(
    args: CreateDetachedSnapshotArgs,
  ): Promise<DetachedSnapshotResult> {
    if (args.commitRef.trim().length === 0 || args.commitRef.startsWith("-")) {
      throw new DaemonError({
        code: "bad_request",
        message: `Invalid commit ref: ${args.commitRef}`,
      });
    }
    const { stdout } = await git(args.repoCwd, [
      "rev-parse",
      "--verify",
      `${args.commitRef}^{commit}`,
    ]);
    const commitSha = stdout.trim();
    const worktreePath = this.#confinedWorktreePath(args.projectId, args.slug);
    await mkdir(dirname(worktreePath), { recursive: true, mode: 0o700 });
    await git(args.repoCwd, ["worktree", "add", "--detach", "--", worktreePath, commitSha]);

    const workspace = this.#workspaces.open(worktreePath, {
      projectId: args.projectId,
      ...(args.parentWorkspaceId !== undefined
        ? { parentWorkspaceId: args.parentWorkspaceId }
        : {}),
      kind: "worktree",
      managedByDaemon: true,
      summary: `review @ ${commitSha.slice(0, 8)}`,
    });

    return { workspace, worktreePath, commitSha };
  }

  /**
   * Remove a daemon-managed worktree, strictly confined to
   * `<supaplaneHome>/worktrees/<projectId>/`, then prune git metadata.
   */
  async removeManagedWorktree(args: RemoveManagedWorktreeArgs): Promise<void> {
    const projectRoot = this.managedRootForProject(args.projectId);
    const target = resolve(args.worktreePath);
    const rel = relative(projectRoot, target);
    if (rel.length === 0 || rel.startsWith("..") || isAbsolute(rel)) {
      throw new DaemonError({
        code: "forbidden",
        message: `Refusing to remove worktree outside managed root: ${args.worktreePath}`,
      });
    }

    if (existsSync(target)) {
      const removeArgs = args.force
        ? ["worktree", "remove", "--force", "--", target]
        : ["worktree", "remove", "--", target];
      try {
        await git(args.repoCwd, removeArgs);
      } catch (err) {
        if (!args.force) throw err;
        this.#logger.warn({ err, target }, "git worktree remove failed; cleaning directory");
        await rm(target, { recursive: true, force: true });
      }
    }

    await git(args.repoCwd, ["worktree", "prune"]).catch((err: unknown) => {
      this.#logger.warn({ err, repoCwd: args.repoCwd }, "git worktree prune failed");
    });

    if (args.deleteBranch !== undefined) {
      await this.validateBranchName(args.deleteBranch, args.repoCwd);
      await git(args.repoCwd, ["branch", args.force ? "-D" : "-d", "--", args.deleteBranch]).catch(
        (err: unknown) => {
          this.#logger.warn({ err, branch: args.deleteBranch }, "git branch delete failed");
        },
      );
    }

    if (args.workspaceId !== undefined) {
      this.#workspaces.removeWorkspace(args.workspaceId);
    }
  }

  /** Return raw `git status --porcelain=v1` output (or `null` when not a git repo). */
  async statusPorcelain(cwd: string): Promise<string | null> {
    if (!existsSync(cwd)) return null;
    try {
      const { stdout } = await git(cwd, ["status", "--porcelain=v1"]);
      return stdout;
    } catch {
      return null;
    }
  }

  /** Return true when `cwd` is a git repo with zero modified/untracked files. */
  async isClean(cwd: string): Promise<boolean> {
    const status = await this.statusPorcelain(cwd);
    if (status === null) {
      throw new DaemonError({ code: "bad_request", message: `Not a git repository: ${cwd}` });
    }
    return status.trim().length === 0;
  }

  /** Inspect working-tree status, diff stat, changed files, and HEAD commit. */
  async inspectDiff(cwd: string, baseRef?: string): Promise<DiffInspectionResult> {
    if (baseRef !== undefined && baseRef.startsWith("-")) {
      throw new DaemonError({ code: "bad_request", message: `Invalid base ref: ${baseRef}` });
    }
    const statusPorcelain = (await this.statusPorcelain(cwd)) ?? "";
    const diffArgs =
      baseRef !== undefined ? ["diff", "--stat", `${baseRef}...HEAD`] : ["diff", "--stat"];
    const nameArgs =
      baseRef !== undefined
        ? ["diff", "--name-only", `${baseRef}...HEAD`]
        : ["diff", "--name-only"];
    const [diffRes, namesRes, headCommit] = await Promise.all([
      git(cwd, diffArgs).catch(() => ({ stdout: "", stderr: "" })),
      git(cwd, nameArgs).catch(() => ({ stdout: "", stderr: "" })),
      this.revParseHead(cwd).catch(() => null),
    ]);
    const porcelainFiles = statusPorcelain
      .split(/\r?\n/u)
      .filter((line) => line.length >= 4)
      .map((line) => line.slice(3).trim())
      .filter((entry) => entry.length > 0);
    const diffFiles = namesRes.stdout
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    const changedFiles = [...new Set([...diffFiles, ...porcelainFiles])];
    return {
      statusPorcelain,
      diffStat: diffRes.stdout.trim(),
      changedFiles,
      headCommit,
    };
  }

  async revParseHead(cwd: string): Promise<string> {
    const { stdout } = await git(cwd, ["rev-parse", "HEAD"]);
    return stdout.trim();
  }

  #confinedWorktreePath(projectId: string, slug: string): string {
    const projectRoot = this.managedRootForProject(projectId);
    const safeSlug = sanitizeSegment(slug);
    const candidate = resolve(projectRoot, safeSlug);
    const rel = relative(projectRoot, candidate);
    if (rel.length === 0 || rel.startsWith("..") || isAbsolute(rel)) {
      throw new DaemonError({
        code: "bad_request",
        message: `Worktree slug escapes managed directory: ${slug}`,
      });
    }
    return candidate;
  }

  async #localBranchExists(repoCwd: string, branch: string): Promise<boolean> {
    try {
      await git(repoCwd, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`]);
      return true;
    } catch {
      return false;
    }
  }

  async #refreshWithBranch(workspaceId: string): Promise<WorkspaceState> {
    const workspace = this.#workspaces.get(workspaceId);
    if (workspace === undefined) {
      throw new DaemonError({ code: "not_found", message: `Unknown workspace: ${workspaceId}` });
    }
    let branch: string | undefined;
    try {
      const { stdout } = await git(workspace.cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
      branch = stdout.trim();
    } catch (err) {
      this.#logger.warn({ err, cwd: workspace.cwd }, "failed to read branch");
    }
    const updated = this.#workspaces.update(workspaceId, {
      ...(branch !== undefined && branch.length > 0 ? { branch } : {}),
    });
    return updated ?? workspace;
  }
}

function sanitizeSegment(value: string): string {
  const safe = value
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  if (safe.length === 0 || safe === "." || safe === "..") {
    throw new DaemonError({ code: "bad_request", message: `Invalid worktree segment: ${value}` });
  }
  return safe;
}

function requireName(target: CheckoutTarget): string {
  if (target.name === undefined || target.name.length === 0) {
    throw new DaemonError({
      code: "bad_request",
      message: `${target.kind} target requires a name`,
    });
  }
  return target.name;
}

function defaultWorktreePath(cwd: string, name: string): string {
  const repo = resolve(cwd);
  const safe = name.replace(/[^a-zA-Z0-9._-]/g, "-");
  return resolve(dirname(repo), `${repo.split("/").pop() ?? "repo"}-${safe}`);
}

/** Parse the NUL-delimited output of `git worktree list --porcelain -z`. */
export function parseWorktreeList(porcelain: string): WorktreeInfo[] {
  const worktrees: WorktreeInfo[] = [];
  let current: { path?: string; branch?: string | null; bare?: boolean } = {};
  const flush = (): void => {
    if (current.path === undefined) return;
    worktrees.push({
      path: current.path,
      branch: current.branch ?? null,
      bare: current.bare === true,
    });
    current = {};
  };
  for (const line of porcelain.split("\0")) {
    if (line.startsWith("worktree ")) {
      flush();
      current = { path: line.slice("worktree ".length) };
    } else if (line.startsWith("branch ")) {
      current.branch = line.slice("branch ".length).replace(/^refs\/heads\//, "");
    } else if (line === "detached") {
      current.branch = null;
    } else if (line === "bare") {
      current.bare = true;
    }
  }
  flush();
  return worktrees;
}

function git(cwd: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  return runGitRaw(cwd, args);
}

function runGitRaw(
  cwd: string | undefined,
  args: string[],
): Promise<{ stdout: string; stderr: string }> {
  const fullArgs = cwd !== undefined ? ["-C", cwd, ...args] : args;
  return new Promise((resolvePromise, rejectPromise) => {
    const options = { timeout: 60_000, env: sanitizedSessionEnv(process.env) };
    execFile("git", fullArgs, options, (err, stdout, stderr) => {
      if (err) {
        rejectPromise(
          new DaemonError({
            code: "internal",
            message: `git ${args.join(" ")} failed: ${stderr.trim() || err.message}`,
            cause: err,
          }),
        );
        return;
      }
      resolvePromise({ stdout, stderr });
    });
  });
}
