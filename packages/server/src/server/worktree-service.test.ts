import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Logger } from "pino";

import { WorkspaceRegistry } from "./workspace-registry.js";
import { parseWorktreeList, WorktreeService } from "./worktree-service.js";

const silentLogger = {
  child: () => silentLogger,
  warn: () => undefined,
  info: () => undefined,
} as unknown as Logger;

function initRepo(path: string): void {
  execFileSync("git", ["init", "-b", "main", path]);
  execFileSync("git", ["-C", path, "config", "user.email", "test@example.com"]);
  execFileSync("git", ["-C", path, "config", "user.name", "Test"]);
  execFileSync("git", ["-C", path, "config", "commit.gpgsign", "false"]);
  execFileSync("git", ["-C", path, "commit", "--allow-empty", "-m", "init"]);
  execFileSync("git", ["-C", path, "branch", "feature-x"]);
}

describe("parseWorktreeList", () => {
  it("parses NUL-delimited porcelain output", () => {
    const parsed = parseWorktreeList(
      [
        "worktree /repo",
        "HEAD abc123",
        "branch refs/heads/main",
        "",
        "worktree /repo-feature",
        "HEAD def456",
        "branch refs/heads/feature-x",
        "",
      ].join("\0"),
    );
    expect(parsed).toEqual([
      { path: "/repo", branch: "main", bare: false },
      { path: "/repo-feature", branch: "feature-x", bare: false },
    ]);
  });

  it("preserves embedded newlines and parses bare and detached worktrees", () => {
    const parsed = parseWorktreeList(
      [
        "worktree /repo.git",
        "bare",
        "",
        "worktree /repo\nbranch refs/heads/not-a-branch",
        "HEAD abc123",
        "detached",
        "locked reason\nworktree /not-a-worktree",
        "",
        "worktree /repo-feature",
        "HEAD def456",
        "branch refs/heads/feature/x",
        "prunable gitdir file points to non-existent location",
        "",
      ].join("\0"),
    );
    expect(parsed).toEqual([
      { path: "/repo.git", branch: null, bare: true },
      { path: "/repo\nbranch refs/heads/not-a-branch", branch: null, bare: false },
      { path: "/repo-feature", branch: "feature/x", bare: false },
    ]);
  });
});

describe("WorktreeService", () => {
  let rootDir: string;
  let repoDir: string;
  let workspaces: WorkspaceRegistry;
  let service: WorktreeService;
  let workspaceId: string;

  beforeEach(async () => {
    rootDir = await mkdtemp(join(tmpdir(), "supaplane-git-"));
    repoDir = join(rootDir, "repo");
    initRepo(repoDir);
    workspaces = new WorkspaceRegistry();
    service = new WorktreeService({ workspaces, logger: silentLogger });
    workspaceId = workspaces.open(repoDir).workspaceId;
  });

  afterEach(async () => {
    await rm(rootDir, { recursive: true, force: true });
  });

  it("checks out a branch and reports it in workspace state", async () => {
    const [updated] = await service.checkout(workspaceId, { kind: "branch", name: "feature-x" });
    expect(updated?.branch).toBe("feature-x");
  });

  it("creates a worktree and registers it as a workspace", async () => {
    const affected = await service.checkout(workspaceId, { kind: "worktree", name: "feature-x" });
    expect(affected).toHaveLength(2);
    const created = affected[1];
    expect(created?.cwd).toBe(`${repoDir}-feature-x`);

    const realWorktreePath = realpathSync(`${repoDir}-feature-x`);
    const worktrees = await service.listWorktrees(workspaceId);
    expect(worktrees.map((w) => w.path)).toContain(realWorktreePath);
    expect(worktrees.find((w) => w.path === realWorktreePath)?.branch).toBe("feature-x");
  });

  it.each([
    ["spaces", "repo with spaces"],
    ["quotes", 'repo"quoted'],
    ["backslashes", "repo\\backslash"],
    ["tabs", "repo\ttab"],
    ["newlines", "repo\nnewline"],
    ["non-ASCII characters", "repo-飛"],
  ])("lists exact worktree paths containing %s", async (_description, directory) => {
    const unusualRepoDir = join(rootDir, directory);
    await rename(repoDir, unusualRepoDir);
    execFileSync("git", ["-C", unusualRepoDir, "config", "core.quotePath", "true"]);
    const unusualWorkspace = workspaces.open(unusualRepoDir);
    await service.checkout(unusualWorkspace.workspaceId, { kind: "worktree", name: "feature-x" });

    const canonicalRepoDir = join(realpathSync(rootDir), directory);
    const expected = [
      { path: canonicalRepoDir, branch: "main", bare: false },
      { path: `${canonicalRepoDir}-feature-x`, branch: "feature-x", bare: false },
    ];
    expect(await service.listWorktrees(unusualWorkspace.workspaceId)).toEqual(expected);
    const linkedWorkspace = workspaces.open(`${unusualRepoDir}-feature-x`);
    expect(await service.listWorktrees(linkedWorkspace.workspaceId)).toEqual(expected);
  });

  it("rejects unknown workspaces", async () => {
    await expect(service.checkout("ws_nope", { kind: "branch", name: "x" })).rejects.toThrow(
      "Unknown workspace",
    );
  });

  it("rejects a missing branch with a git error", async () => {
    await expect(
      service.checkout(workspaceId, { kind: "branch", name: "does-not-exist" }),
    ).rejects.toThrow("git checkout does-not-exist failed");
  });

  it("validates branch names, manages confined worktrees, detached snapshots, diff inspection, and cleanup", async () => {
    const homeDir = join(rootDir, "supaplane-home");
    const managedService = new WorktreeService({
      workspaces,
      supaplaneHome: homeDir,
      logger: silentLogger,
    });
    const projectId = workspaces.get(workspaceId)!.projectId!;

    await expect(managedService.validateBranchName("-evil", repoDir)).rejects.toThrow(
      /Invalid git branch name/,
    );
    await expect(managedService.validateBranchName("bad..branch", repoDir)).rejects.toThrow(
      /Invalid git branch name/,
    );

    const created = await managedService.createManagedWorktree({
      projectId,
      repoCwd: repoDir,
      slug: "task-1",
      branch: "worker/task-1",
    });
    expect(created.worktreePath).toBe(join(homeDir, "worktrees", projectId, "task-1"));
    expect(created.workspace.kind).toBe("worktree");
    expect(created.workspace.managedByDaemon).toBe(true);
    expect(await managedService.isClean(created.worktreePath)).toBe(true);

    // Dirty tree detection & diff inspection
    await writeFile(join(created.worktreePath, "hello.txt"), "world\n", "utf8");
    expect(await managedService.isClean(created.worktreePath)).toBe(false);
    const diff = await managedService.inspectDiff(created.worktreePath);
    expect(diff.changedFiles).toContain("hello.txt");

    // Commit and create detached snapshot worktree
    execFileSync("git", ["-C", created.worktreePath, "add", "hello.txt"]);
    execFileSync("git", ["-C", created.worktreePath, "commit", "-m", "add hello"]);
    const head = await managedService.revParseHead(created.worktreePath);

    const snapshot = await managedService.createDetachedSnapshotWorktree({
      projectId,
      repoCwd: repoDir,
      slug: "review-1",
      commitRef: head,
    });
    expect(snapshot.commitSha).toBe(head);
    expect(snapshot.worktreePath).toBe(join(homeDir, "worktrees", projectId, "review-1"));
    expect(existsSync(join(snapshot.worktreePath, "hello.txt"))).toBe(true);

    // Path confinement refuses removing anything outside managed project root
    await expect(
      managedService.removeManagedWorktree({
        projectId,
        repoCwd: repoDir,
        worktreePath: repoDir,
      }),
    ).rejects.toThrow(/outside managed root/);

    await managedService.removeManagedWorktree({
      projectId,
      repoCwd: repoDir,
      worktreePath: snapshot.worktreePath,
      workspaceId: snapshot.workspace.workspaceId,
      force: true,
    });
    expect(existsSync(snapshot.worktreePath)).toBe(false);

    await managedService.removeManagedWorktree({
      projectId,
      repoCwd: repoDir,
      worktreePath: created.worktreePath,
      workspaceId: created.workspace.workspaceId,
      deleteBranch: "worker/task-1",
      force: true,
    });
    expect(existsSync(created.worktreePath)).toBe(false);
  });
});
