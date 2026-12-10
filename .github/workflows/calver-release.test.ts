import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isMap, isSeq, parseDocument } from "yaml";

const workflow = parseDocument(
  readFileSync(new URL("./calver-release.yml", import.meta.url), "utf8"),
);

const mockGitHub = `
date() {
  printf '%s\\n' "$RELEASE_DATE"
}

gh() {
  case "$1 $2" in
    "release list")
      if [[ " $* " == *" --exclude-pre-releases "* ]]; then
        printf '%s\\n' "$PREVIOUS_STABLE"
      else
        printf '%s\\n' "$LATEST_NIGHTLY"
      fi
      ;;
    "release create")
      shift 2
      printf '%s\\n' "$@"
      ;;
    *) return 1 ;;
  esac
}
`;

describe("stable release changelog", () => {
  it.each([
    { scenario: "includes changes from every intervening nightly", dateTagExists: false },
    { scenario: "skips publishing when the date tag already exists", dateTagExists: true },
  ])("$scenario", ({ dateTagExists }) => {
    const steps = workflow.getIn(["jobs", "release", "steps"]);
    const stableStep = isSeq(steps)
      ? steps.items.find(
          (step) => isMap(step) && step.get("if") === "github.event_name == 'workflow_dispatch'",
        )
      : undefined;
    const script = isMap(stableStep) ? stableStep.get("run") : undefined;
    expect(script).toBeTypeOf("string");

    const cwd = mkdtempSync(join(tmpdir(), "supaplane-calver-release-"));
    const previousStable = "2026.12.01";
    const latestNightly = "2026.12.03-nightly";
    const releaseDate = "2026.12.04";
    const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
    try {
      git("init", "--quiet");
      git("config", "user.name", "Release Test");
      git("config", "user.email", "release@example.invalid");
      git("config", "commit.gpgsign", "false");
      git("config", "tag.gpgsign", "false");
      git("config", "core.hooksPath", join(cwd, "hooks"));
      git("commit", "--allow-empty", "--quiet", "-m", "Previous stable");
      git("tag", previousStable);
      git("commit", "--allow-empty", "--quiet", "-m", "First nightly change");
      git("tag", "2026.12.02-nightly");
      git("commit", "--allow-empty", "--quiet", "-m", "Second nightly change");
      git("tag", latestNightly);
      git("commit", "--allow-empty", "--quiet", "-m", "Change after the nightlies");
      const releaseCommit = git("rev-parse", "HEAD");
      if (dateTagExists) {
        git("tag", releaseDate, latestNightly);
      }

      const args = execFileSync(
        "bash",
        ["--noprofile", "--norc", "-c", mockGitHub + String(script)],
        {
          cwd,
          encoding: "utf8",
          env: {
            ...process.env,
            GITHUB_SHA: releaseCommit,
            PREVIOUS_STABLE: previousStable,
            LATEST_NIGHTLY: latestNightly,
            RELEASE_DATE: releaseDate,
          },
        },
      )
        .trim()
        .split("\n");

      const expectedArgs = dateTagExists
        ? [
            `::notice::Stable release tag ${releaseDate} already exists. Stable releases use one tag per UTC day.`,
          ]
        : [
            releaseDate,
            "--target",
            releaseCommit,
            "--title",
            releaseDate,
            "--latest",
            "--generate-notes",
            "--notes-start-tag",
            previousStable,
          ];
      expect(args).toStrictEqual(expectedArgs);
    } finally {
      rmSync(cwd, { force: true, recursive: true });
    }
  });
});
