import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const fixtureRoot = realpathSync(mkdtempSync(join(tmpdir(), "supaplane-package-lint-")));
const toolBin = fileURLToPath(new URL("../node_modules/.bin", import.meta.url));
const nodeImportWarning = "eslint-plugin-import(no-nodejs-modules)";
const magicNumberWarning = "eslint(no-magic-numbers)";
const policyWarnings = new Set([
  nodeImportWarning,
  magicNumberWarning,
  "eslint(no-use-before-define)",
]);
const nodeSource = 'import path from "node:path";\nexport const root = path.resolve(String(42));\n';

describe("package lint", () => {
  beforeAll(() => {
    copyFileSync(
      new URL("../.oxlintrc.json", import.meta.url),
      join(fixtureRoot, ".oxlintrc.json"),
    );
  });

  afterAll(() => {
    rmSync(fixtureRoot, { recursive: true, force: true });
  });

  it.each([
    {
      packageName: "app",
      filename: "app/entry.tsx",
      source:
        "export function Screen() { return <div>{previewSize + 42}</div>; }\nconst previewSize = 1;\n",
      warnings: [magicNumberWarning],
    },
    {
      packageName: "cli",
      filename: "src/entry.ts",
      source: nodeSource,
      warnings: [magicNumberWarning],
    },
    {
      packageName: "client",
      filename: "src/entry.ts",
      source: nodeSource,
      warnings: [nodeImportWarning, magicNumberWarning],
    },
    {
      packageName: "protocol",
      filename: "src/entry.ts",
      source: nodeSource,
      warnings: [nodeImportWarning, magicNumberWarning],
    },
    {
      packageName: "server",
      filename: "src/entry.ts",
      source: nodeSource,
      warnings: [magicNumberWarning],
    },
    {
      packageName: "desktop",
      filename: "src/main.ts",
      source: nodeSource,
      warnings: [magicNumberWarning],
    },
    {
      packageName: "web",
      filename: "src/entry.ts",
      source: nodeSource,
      warnings: [nodeImportWarning, magicNumberWarning],
    },
  ])(
    "applies the root policy when running $packageName lint",
    ({ packageName, filename, source, warnings }) => {
      const packageDir = join(fixtureRoot, "packages", packageName);
      const fixturePath = join(packageDir, filename);
      mkdirSync(dirname(fixturePath), { recursive: true });
      writeFileSync(fixturePath, source);
      copyFileSync(
        new URL(`../packages/${packageName}/package.json`, import.meta.url),
        join(packageDir, "package.json"),
      );

      const result = spawnSync("bun", ["run", "--cwd", packageDir, "lint", "--format", "json"], {
        cwd: fixtureRoot,
        encoding: "utf8",
        env: { ...process.env, PATH: [toolBin, process.env.PATH].join(delimiter) },
      });
      expect(result).toMatchObject({ status: 0 });
      const { diagnostics } = JSON.parse(result.stdout) as { diagnostics: { code: string }[] };
      const warningsFound = diagnostics
        .map(({ code }) => code)
        .filter((code) => policyWarnings.has(code));
      expect(warningsFound.sort()).toStrictEqual(warnings.toSorted());
    },
  );
});
