import { execFileSync } from "node:child_process";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  deterministicProjectId,
  deterministicWorkspaceId,
  ProjectRegistry,
} from "./project-registry.js";

function initRepo(path: string): void {
  execFileSync("git", ["init", "-b", "main", path]);
  execFileSync("git", ["-C", path, "config", "user.email", "test@example.com"]);
  execFileSync("git", ["-C", path, "config", "user.name", "Test"]);
  execFileSync("git", ["-C", path, "config", "commit.gpgsign", "false"]);
  execFileSync("git", ["-C", path, "commit", "--allow-empty", "-m", "init"]);
  execFileSync("git", ["-C", path, "branch", "feature-a"]);
}

describe("ProjectRegistry", () => {
  let rootDir: string;
  let homeDir: string;
  let repoDir: string;

  beforeEach(async () => {
    rootDir = await mkdtemp(join(tmpdir(), "supaplane-prj-reg-"));
    homeDir = join(rootDir, "home");
    repoDir = join(rootDir, "repo");
    initRepo(repoDir);
  });

  afterEach(async () => {
    await rm(rootDir, { recursive: true, force: true });
  });

  it("derives deterministic project and workspace IDs and shares projectId across worktrees", () => {
    const wtDir = join(rootDir, "repo-wt");
    execFileSync("git", ["-C", repoDir, "worktree", "add", wtDir, "feature-a"]);

    const registry = new ProjectRegistry({ supaplaneHome: homeDir });
    const mainWs = registry.open(repoDir);
    const linkedWs = registry.open(wtDir);

    expect(mainWs.workspaceId).toMatch(/^ws_[a-f0-9]{16}$/);
    expect(mainWs.projectId).toMatch(/^prj_[a-f0-9]{16}$/);
    expect(mainWs.kind).toBe("local_checkout");
    expect(linkedWs.kind).toBe("worktree");
    expect(linkedWs.projectId).toBe(mainWs.projectId);
    expect(linkedWs.workspaceId).not.toBe(mainWs.workspaceId);
    expect(registry.listProjects()).toHaveLength(1);
    expect(deterministicWorkspaceId(mainWs.cwd)).toBe(mainWs.workspaceId);
    expect(deterministicProjectId("same")).toBe(deterministicProjectId("same"));
  });

  it("restores a workspace ID only for the directory it names", () => {
    const registry = new ProjectRegistry();
    const otherDir = join(rootDir, "other");
    const workspaceId = deterministicWorkspaceId(repoDir);

    expect(registry.restore(workspaceId, repoDir)?.workspaceId).toBe(workspaceId);
    expect(registry.restore(workspaceId, otherDir)).toBeUndefined();
    expect(registry.restore("ws_1", otherDir)).toBeUndefined();
    expect(registry.restore(deterministicWorkspaceId(otherDir), `${otherDir}/../other`)).toBe(
      undefined,
    );
    expect(new ProjectRegistry().restore(deterministicWorkspaceId(repoDir), otherDir)).toBe(
      undefined,
    );
  });

  it("persists index atomically with 0o600 permissions and restores across reloads", async () => {
    const first = new ProjectRegistry({ supaplaneHome: homeDir });
    const { project, workspace } = first.openProject(repoDir);
    first.updateProject(project.projectId, {
      coordinatorSessionId: "ses_coord_1",
      contextRevision: 3,
    });

    const indexPath = join(homeDir, "projects", "index.json");
    const info = await stat(indexPath);
    expect(info.mode & 0o777).toBe(0o600);

    const reloaded = new ProjectRegistry({ supaplaneHome: homeDir });
    expect(reloaded.getProject(project.projectId)?.coordinatorSessionId).toBe("ses_coord_1");
    expect(reloaded.getProject(project.projectId)?.contextRevision).toBe(3);
    expect(reloaded.get(workspace.workspaceId)?.cwd).toBe(workspace.cwd);
  });
});
