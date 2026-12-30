import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorkspaceChangesArgsSchema, WorkspaceChangesSchema } from "@echohello/protocol";
import { execFileSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { inspectChanges } from "./inspect-changes.js";

describe("workspace changes", () => {
  const path = "--a\tb\nc";
  let cwd: string;
  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), "supaplane-inspect-"));
    const git = (...args: string[]) => execFileSync("git", args, { cwd });
    git("init", "-q");
    await writeFile(join(cwd, path), "old\n".repeat(4));
    await writeFile(join(cwd, "image.png"), Buffer.from([0, 1]));
    git("add", "--", ".");
    git(
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "core.hooksPath=/dev/null",
      "commit",
      "-qm",
      "fixture",
    );
    await writeFile(join(cwd, path), "new\n".repeat(12));
    await writeFile(join(cwd, "image.png"), Buffer.from([0, 2]));
    git("config", "diff.external", "false");
  });
  afterEach(async () => {
    await rm(cwd, { recursive: true, force: true });
  });

  it("preserves NUL-delimited paths and requests a literal, read-only patch", async () => {
    const result = WorkspaceChangesSchema.parse(await inspectChanges(cwd, path));
    expect(result.files[0]).toMatchObject({ path, additions: 12, deletions: 4 });
    expect(result.files[1]).toMatchObject({ additions: null, deletions: null });
    expect(result.preview?.path).toBe(path);
    expect(result.preview?.diff).toContain("-old\n+new");
  });

  it("only previews listed files and refuses symlinks", async () => {
    await writeFile(join(cwd, "new.txt"), "one\ntwo");
    await symlink("new.txt", join(cwd, "link"));
    const result = await inspectChanges(cwd, "new.txt");
    expect(result.files.find((file) => file.path === "new.txt")).toMatchObject({
      untracked: true,
      additions: 2,
      deletions: 0,
    });
    expect(result.preview?.diff).toBe("+one\n+two");
    expect((await inspectChanges(cwd, "link")).preview).toBeNull();
    expect((await inspectChanges(cwd, "../outside")).preview).toBeNull();
    expect(WorkspaceChangesArgsSchema.safeParse({ workspaceId: "ws_1", cwd: "/" }).success).toBe(
      false,
    );
  });
});
