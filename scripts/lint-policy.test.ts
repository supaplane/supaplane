import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const fixtureDir = realpathSync(mkdtempSync(join(tmpdir(), "supaplane-lint-policy-")));
const configPath = join(fixtureDir, ".oxlintrc.json");
const oxlintPath = fileURLToPath(new URL("../node_modules/.bin/oxlint", import.meta.url));
copyFileSync(new URL("../.oxlintrc.json", import.meta.url), configPath);

afterAll(() => {
  rmSync(fixtureDir, { recursive: true, force: true });
});

function lintFixture(filename: string, source: string) {
  const fixturePath = join(fixtureDir, filename);
  mkdirSync(dirname(fixturePath), { recursive: true });
  writeFileSync(fixturePath, source);
  const result = spawnSync(oxlintPath, ["--config", configPath, "--format", "json", fixturePath], {
    encoding: "utf8",
    cwd: fixtureDir,
  });
  expect(result.error).toBeUndefined();
  expect(result.signal).toBeNull();
  const report = JSON.parse(result.stdout) as {
    diagnostics: { code?: string; severity: string; message: string }[];
  };
  return { status: result.status, diagnostics: report.diagnostics };
}

describe("lint policy", () => {
  it("allows public interface methods that do not use instance state", () => {
    const result = lintFixture(
      "packages/server/src/provider.ts",
      `interface Provider {
  listModels(): string[];
}

export class DefaultProvider implements Provider {
  listModels(): string[] {
    return [this.defaultModel(), this.fallbackModel()];
  }

  protected defaultModel(): string {
    return "default";
  }

  private fallbackModel(): string {
    return "fallback";
  }
}

export class StatelessProvider implements Provider {
  listModels(): string[] {
    return [];
  }
}
`,
    );

    expect(result.status).toBe(0);
    const methods = result.diagnostics
      .filter(({ code }) => code === "eslint(class-methods-use-this)")
      .map(({ message }) => message)
      .sort();
    expect(methods).toEqual([
      "Expected method `defaultModel` to have this.",
      "Expected method `fallbackModel` to have this.",
    ]);
  });

  it("warns on a stateless method in a class without an interface", () => {
    const result = lintFixture(
      "packages/server/src/catalogue.ts",
      `export class Catalogue {
  listModels(): string[] {
    return [];
  }
}
`,
    );

    expect(result.status).toBe(0);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({ code: "eslint(class-methods-use-this)", severity: "warning" }),
    );
  });

  it("allows bitwise operations in the seeded Cast generator and warns elsewhere", () => {
    const source = `export function mixSeed(seed: number): number {
  return ((seed ^ (seed >>> 15)) | 1) >>> 0;
}
`;
    const generator = lintFixture("packages/cast/src/params.ts", source);
    const otherCastSource = lintFixture("packages/cast/src/other.ts", source);

    expect(generator.status).toBe(0);
    expect(otherCastSource.status).toBe(0);
    expect(generator.diagnostics.map(({ code }) => code)).not.toContain("eslint(no-bitwise)");
    expect(otherCastSource.diagnostics.filter(({ code }) => code === "eslint(no-bitwise)")).toEqual(
      Array(4).fill(expect.objectContaining({ severity: "warning" })),
    );
  });

  it("allows direct object property reads and assignments", () => {
    const result = lintFixture(
      "packages/server/src/property-access.ts",
      `export function read(source: { current: string; next: string }): string {
  const current = source.current;
  let next = current;
  next = source.next;
  return next;
}
`,
    );

    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain(
      "eslint(prefer-destructuring)",
    );
  });

  it("keeps array destructuring warnings", () => {
    const result = lintFixture(
      "packages/server/src/array-access.ts",
      `export function read(values: [string, string]): string {
  const first = values[0];
  return first;
}
`,
    );

    expect(result.status).toBe(0);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({ code: "eslint(prefer-destructuring)", severity: "warning" }),
    );
  });

  it("requires captions and preserves focus when a Storybook preview loads", () => {
    const result = lintFixture(
      "packages/web/src/stories/motion.stories.tsx",
      `export const NarratedClip = () => <video src="/narration.webm" />;
export const PreviewControl = () => <button type="button" autoFocus>Play</button>;
`,
    );

    expect(result.status).toBe(1);
    expect(result.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "eslint-plugin-jsx-a11y(media-has-caption)",
          severity: "error",
        }),
        expect.objectContaining({
          code: "eslint-plugin-jsx-a11y(no-autofocus)",
          severity: "error",
        }),
      ]),
    );
  });

  it("allows a silent decorative clip and a standard playback control in a story", () => {
    const result = lintFixture(
      "packages/web/src/stories/motion.stories.tsx",
      `export const SilentClip = () => <video src="/walk.webm" muted aria-hidden="true" />;
export const PreviewControl = () => <button type="button">Play</button>;
`,
    );

    expect(result.status).toBe(0);
    expect(result.diagnostics).not.toContainEqual(expect.objectContaining({ severity: "error" }));
  });

  it("requires titled frames and rejects legacy animated elements in Storybook", () => {
    const result = lintFixture(
      "packages/web/src/stories/motion.stories.tsx",
      `export const Playground = () => <iframe src="/cast/index.html" sandbox="allow-scripts" />;
export const AnimatedHeading = () => <marquee>Passenger crossing</marquee>;
`,
    );

    expect(result.status).toBe(1);
    expect(result.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "eslint-plugin-jsx-a11y(iframe-has-title)",
          severity: "error",
        }),
        expect.objectContaining({
          code: "eslint-plugin-jsx-a11y(no-distracting-elements)",
          severity: "error",
        }),
      ]),
    );
  });

  it("allows a labelled Cast preview with standard markup", () => {
    const result = lintFixture(
      "packages/web/src/stories/cast.stories.tsx",
      `export const Playground = () =>
  <iframe src="/cast/index.html" sandbox="allow-scripts" title="Cast animation playground" />;
`,
    );

    expect(result.status).toBe(0);
    expect(result.diagnostics).not.toContainEqual(expect.objectContaining({ severity: "error" }));
  });

  it.each([
    ["packages/cast/src/array-types.ts", false],
    ["packages/server/src/array-types.ts", true],
  ])("scopes generic array type warnings for %s", (filename, warns) => {
    const result = lintFixture(filename, "export type JointPositions = Array<[number, number]>;\n");
    expect(result.status).toBe(0);
    expect(
      result.diagnostics.some(
        ({ code, severity }) => code === "typescript-eslint(array-type)" && severity === "warning",
      ),
    ).toBe(warns);
  });

  it.each([
    ["++", "let index = 0; index < limit"],
    ["--", "let index = limit; index > 0"],
  ])("allows %s in for loop updates and warns outside them", (operator, loopHeader) => {
    const loop = lintFixture(
      "packages/cast/src/loop-counter.ts",
      `export function walk(limit: number, visit: (index: number) => void): void {
  for (${loopHeader}; index${operator}) {
    visit(index);
  }
}
`,
    );
    const standalone = lintFixture(
      "packages/cast/src/standalone-counter.ts",
      `export function step(start: number): number {
  let index = start;
  index${operator};
  return index;
}
`,
    );
    const warning = expect.objectContaining({ code: "eslint(no-plusplus)", severity: "warning" });
    expect(loop.status).toBe(0);
    expect(loop.diagnostics).not.toContainEqual(warning);
    expect(standalone.status).toBe(0);
    expect(standalone.diagnostics).toContainEqual(warning);
  });

  it.each([
    "packages/cast/src/loop-guard.ts",
    "packages/server/src/loop-guard.ts",
    "packages/web/src/loop-guard.tsx",
  ])("allows continue in loop guards in %s", (filename) => {
    const result = lintFixture(
      filename,
      `export function visitLabels(labels: string[], visit: (label: string) => void): void {
  for (const label of labels) {
    if (label === "") continue;
    visit(label);
  }
}
`,
    );
    expect(result.status).toBe(0);
    expect(result.diagnostics).not.toContainEqual(
      expect.objectContaining({ code: "eslint(no-continue)" }),
    );
  });

  it("checks comment opening lines and allows lowercase continuation lines", () => {
    const result = lintFixture(
      "packages/server/src/comment-capitalization.ts",
      `// Build the label from the stored name
// and keep it stable across reconnects.
export const label = "Ready";

// lowercase text starts a new comment.
export const status = "Connected";
`,
    );
    expect(result.status).toBe(0);
    expect(
      result.diagnostics.filter(
        ({ code, severity }) => code === "eslint(capitalized-comments)" && severity === "warning",
      ),
    ).toHaveLength(1);
  });

  it.each([
    "packages/cast/src/passenger.ts",
    "packages/cast/demo/main.ts",
    "packages/cast/src/rig.test.ts",
  ])("allows lowercase section labels in %s", (filename) => {
    const result = lintFixture(
      filename,
      `// legs
export function clamp(value: number): number {
  if (value < 0) return 0; // never sink below the floor
  return value;
}
`,
    );
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain(
      "eslint(capitalized-comments)",
    );
  });

  it.each(["packages/server/src/entry.ts", "packages/castaway/entry.ts"])(
    "keeps lowercase comment warnings outside Cast in %s",
    (filename) => {
      const result = lintFixture(
        filename,
        `// legs
export function clamp(value: number): number {
  if (value < 0) return 0; // never sink below the floor
  return value;
}
`,
      );
      expect(result.status).toBe(0);
      expect(
        result.diagnostics.filter(
          ({ code, severity }) => code === "eslint(capitalized-comments)" && severity === "warning",
        ),
      ).toHaveLength(2);
    },
  );

  it.each(["packages/cast/src/geometry.ts", "packages/cast/src/rig.test.ts"])(
    "keeps suspicious errors alongside the comment exception in %s",
    (filename) => {
      const result = lintFixture(filename, "// legs\ndebugger;\n");
      expect(result.status).toBe(1);
      expect(result.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: "eslint(no-debugger)", severity: "error" }),
        ]),
      );
    },
  );

  it.each([
    ["numeric assertions in test files", "entry.test.ts", false],
    ["numeric assertions in spec files", "entry.spec.ts", false],
    ["numeric literals in production files", "entry.ts", true],
  ])("checks %s", (_kind, filename, warns) => {
    const source = warns
      ? "export function delay(retries: number): number { return retries * 250; }\n"
      : `import { expect, it } from "vitest";
it("reports the expected delay", () => {
  expect(Number("250")).toBe(250);
});
`;
    const result = lintFixture(`packages/server/src/${filename}`, source);
    expect(result.status).toBe(0);
    expect(
      result.diagnostics.some(
        ({ code, severity }) => code === "eslint(no-magic-numbers)" && severity === "warning",
      ),
    ).toBe(warns);
  });

  it.each([
    [
      "assignments inside try blocks",
      "entry.ts",
      `export function readLabel(read: () => string): string {
  let label: string;
  try {
    label = read();
  } catch {
    return "Unavailable";
  }
  return label;
}
`,
    ],
    [
      "test fixture setup",
      "entry.test.ts",
      `import { beforeEach, describe, expect, it } from "vitest";

describe("label fixture", () => {
  let labels: string[];
  beforeEach(() => {
    labels = ["Ready"];
  });
  it("reads the fixture label", () => {
    expect(labels[0]).toBe("Ready");
  });
});
`,
    ],
  ])("allows deferred initialisation for %s", (_kind, filename, source) => {
    const result = lintFixture(`packages/server/src/${filename}`, source);
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain("eslint(init-declarations)");
  });

  it("allows void as a standalone statement", () => {
    const result = lintFixture(
      "packages/server/src/entry.ts",
      "export function dispatch(run: () => Promise<void>): void { void run(); }\n",
    );
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain("eslint(no-void)");
  });

  it("warns when a void expression is used as a value", () => {
    const result = lintFixture(
      "packages/server/src/entry.ts",
      "export function dispatch(run: () => Promise<void>): undefined { return void run(); }\n",
    );
    expect(result.status).toBe(0);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({ code: "eslint(no-void)", severity: "warning" }),
    );
  });

  const statementCap = 30;

  function statementSequence(count: number): string {
    const lines: string[] = [];
    for (let step = 1; step <= count; step += 1) {
      lines.push(`  check(${step});`);
    }
    return `export function checkSequence(check: (step: number) => void): void {\n${lines.join("\n")}\n}\n`;
  }

  it("allows a production function at the statement cap", () => {
    const result = lintFixture("packages/server/src/entry.ts", statementSequence(statementCap));
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain("eslint(max-statements)");
  });

  it.each([
    ["entry.test.ts", false],
    ["entry.spec.ts", false],
    ["entry.ts", true],
  ])("checks the statement-count rule in %s", (filename, warns) => {
    const result = lintFixture(
      `packages/server/src/${filename}`,
      statementSequence(statementCap + 1),
    );
    expect(result.status).toBe(0);
    expect(
      result.diagnostics.some(
        ({ code, severity }) => code === "eslint(max-statements)" && severity === "warning",
      ),
    ).toBe(warns);
  });

  it("allows inferred return types in the standalone Cast demo", () => {
    const result = lintFixture(
      "packages/cast/demo/main.ts",
      'function formatLabel(name: string) { return name.toUpperCase(); }\nconsole.log(formatLabel("Cast"));\n',
    );
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain(
      "typescript-eslint(explicit-function-return-type)",
    );
  });

  it.each([
    ["packages/web/src/components/Label.tsx", false],
    ["packages/app/app/connect.tsx", false],
    ["packages/web/src/label.ts", true],
    ["packages/app/src/label.ts", true],
    ["scripts/label.test.ts", false],
    ["packages/server/src/label.spec.ts", false],
    ["packages/cast/src/label.test.tsx", false],
  ])("checks inferred return types in %s", (filename, warns) => {
    const result = lintFixture(
      filename,
      'function formatLabel(name: string) { return name.toUpperCase(); }\nexport const label = formatLabel("Supaplane");\n',
    );
    expect(result.status).toBe(0);
    expect(
      result.diagnostics.some(
        ({ code, severity }) =>
          code === "typescript-eslint(explicit-function-return-type)" && severity === "warning",
      ),
    ).toBe(warns);
  });

  it.each(["packages/web/src/components/Label.tsx", "packages/app/app/connect.tsx"])(
    "allows inferred component return types in %s",
    (filename) => {
      const result = lintFixture(
        filename,
        "export function Label({ text }: { text: string }) { return <>{text}</>; }\n",
      );
      expect(result.status).toBe(0);
      expect(result.diagnostics.map(({ code }) => code)).not.toContain(
        "typescript-eslint(explicit-module-boundary-types)",
      );
    },
  );

  it.each([
    "packages/web/src/label.ts",
    "packages/app/src/label.ts",
    "packages/client/src/label.ts",
    "packages/web/src/components/Label.test.tsx",
    "packages/app/src/Label.spec.tsx",
    "packages/cast/src/label.test.tsx",
  ])("keeps module boundary type warnings in %s", (filename) => {
    const result = lintFixture(
      filename,
      "export function formatLabel(text: string) { return text.toUpperCase(); }\n",
    );
    expect(result.status).toBe(0);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "typescript-eslint(explicit-module-boundary-types)",
        severity: "warning",
      }),
    );
  });

  it.each([
    ["packages/web/src/state/workbench.ts", true],
    ["packages/client/src/ws-driver.test.ts", false],
    ["packages/server/src/entry.spec.ts", false],
    ["packages/cast/demo/main.ts", false],
  ])("checks non-null assertions in %s", (filename, warns) => {
    const result = lintFixture(
      filename,
      "export function label(value: string | undefined): string { return value!; }\n",
    );
    expect(result.status).toBe(0);
    expect(
      result.diagnostics.some(
        ({ code, severity }) =>
          code === "typescript-eslint(no-non-null-assertion)" && severity === "warning",
      ),
    ).toBe(warns);
  });

  it("keeps explicit return type warnings in the Cast library", () => {
    const result = lintFixture(
      "packages/cast/src/entry.ts",
      'function formatLabel(name: string) { return name.toUpperCase(); }\nexport const label = formatLabel("Cast");\n',
    );
    expect(result.status).toBe(0);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "typescript-eslint(explicit-function-return-type)",
        severity: "warning",
      }),
    );
  });

  it.each([
    ["packages/cast/src/passenger.ts", "D", false],
    ["packages/cast/src/passenger.ts", "DB", false],
    ["packages/cast/demo/main.ts", "R", false],
    ["packages/cast/src/passenger.ts", "R", true],
    ["packages/cast/demo/main.ts", "D", true],
    ["packages/cast/src/entry.ts", "DB", true],
  ])("checks constructor lint in %s for %s", (filename, name, warns) => {
    const result = lintFixture(
      filename,
      `export function sample(${name}: () => number): number { return ${name}(); }\n`,
    );
    expect(result.status).toBe(0);
    expect(
      result.diagnostics.some(
        ({ code, severity }) => code === "eslint(new-cap)" && severity === "warning",
      ),
    ).toBe(warns);
  });

  it.each(["packages/cast/src/passenger.ts", "packages/cast/demo/main.ts"])(
    "keeps lowercase constructor warnings in %s",
    (filename) => {
      const result = lintFixture(
        filename,
        "export function make(sample: new () => object): object { return new sample(); }\n",
      );
      expect(result.status).toBe(0);
      expect(result.diagnostics).toContainEqual(
        expect.objectContaining({ code: "eslint(new-cap)", severity: "warning" }),
      );
    },
  );

  it.each([
    [
      "comparisons",
      "export function isMissing(value: string | undefined): boolean { return value === undefined; }\n",
    ],
    [
      "optional return values",
      "export function findLabel(labels: readonly string[]): string | undefined { return labels.length > 0 ? labels[0] : undefined; }\n",
    ],
  ])("allows explicit undefined in %s", (_kind, source) => {
    const result = lintFixture("packages/server/src/entry.ts", source);
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain("eslint(no-undefined)");
  });

  it.each([
    [
      "shadowing undefined",
      "export function isMissing(undefined: string): boolean { return undefined.length === 0; }\n",
      "eslint(no-shadow-restricted-names)",
    ],
    ["assigning to global undefined", "export {};\nundefined = 1;\n", "eslint(no-global-assign)"],
  ])("rejects %s", (_kind, source, code) => {
    const result = lintFixture("packages/server/src/entry.ts", source);
    expect(result.status).toBe(1);
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ code, severity: "error" }));
  });

  it.each([
    [
      "builtin and package imports",
      'import { tmpdir } from "node:os";\nimport { join } from "node:path";\n\nimport { Client, type Options } from "@echohello/client";\nexport const directory = join(tmpdir(), "client");\nexport function connect(options: Options) { return new Client(options); }\n',
    ],
    [
      "side-effect and local imports",
      'import "./bootstrap.js";\nimport { start } from "./start.js";\nimport { configure } from "./configure.js";\nexport const client = start(configure());\n',
    ],
  ])("allows declaration order for %s", (_kind, source) => {
    const result = lintFixture("packages/server/src/entry.ts", source);
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain("eslint(sort-imports)");
  });

  it.each([
    [
      "a value import followed by an earlier-sorting type",
      'import { createOpencode, type OpencodeClient } from "@opencode-ai/sdk";\nexport function open(client: OpencodeClient) { return createOpencode(client); }\n',
    ],
    [
      "a camelCase binding followed by a constant",
      'import { resolveSupaplaneHome, SUPAPLANE_VERSION } from "./paths.js";\nexport const home = resolveSupaplaneHome(SUPAPLANE_VERSION);\n',
    ],
    [
      "unsorted value members",
      'import { start, configure } from "./client.js";\nexport const client = start(configure());\n',
    ],
  ])("allows import member order for %s", (_kind, source) => {
    const result = lintFixture("packages/server/src/entry.ts", source);
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain("eslint(sort-imports)");
  });

  it.each([
    [
      "value imports",
      'import { workspaceName } from "../shared.js";\nexport const name = workspaceName;\n',
    ],
    [
      "type imports",
      'import type { WorkspaceName } from "../shared.js";\nexport type Name = WorkspaceName;\n',
    ],
    ["re-exports", 'export { workspaceName } from "../shared.js";\n'],
  ])("allows parent-relative %s in a workspace package", (_kind, source) => {
    const sharedPath = join(fixtureDir, "packages/server/src/relative-imports/shared.ts");
    mkdirSync(dirname(sharedPath), { recursive: true });
    writeFileSync(
      sharedPath,
      'export type WorkspaceName = string;\nexport const workspaceName: WorkspaceName = "demo";\n',
    );

    const result = lintFixture("packages/server/src/relative-imports/nested/entry.ts", source);
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain(
      "eslint-plugin-import(no-relative-parent-imports)",
    );
  });

  it.each([
    [
      "mixed value and type imports",
      'import { Client, type Options } from "./client.js";\nexport function connect(options: Options) { return new Client(options); }\n',
    ],
    [
      "inline type-only imports",
      'import { type Options } from "./client.js";\nexport type ClientOptions = Options;\n',
    ],
    [
      "aliased inline types",
      'import { type Options as ClientOptions } from "./client.js";\nexport type Options = ClientOptions;\n',
    ],
    [
      "top-level type imports",
      'import type { Options } from "./client.js";\nexport type ClientOptions = Options;\n',
    ],
    [
      "type namespace imports",
      'import type * as Client from "./client.js";\nexport type ClientOptions = Client.Options;\n',
    ],
  ])("allows type import style for %s", (_kind, source) => {
    const result = lintFixture("packages/client/src/entry.ts", source);
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain(
      "eslint-plugin-import(consistent-type-specifier-style)",
    );
  });

  it.each([
    [
      "synchronous tests",
      'import { expect, it } from "vitest";\nit("ready", () => { expect(true).toBe(true); });\n',
    ],
    [
      "asynchronous tests",
      'import { expect, test } from "vitest";\ntest("ready", async () => { expect(await Promise.resolve(true)).toBe(true); });\n',
    ],
    [
      "parameterised tests",
      'import { expect, it } from "vitest";\nit.each([true, false])("ready: %s", (ready) => { expect(ready).toBe(ready); });\n',
    ],
  ])("allows the runner default timeout for %s", (_kind, source) => {
    const result = lintFixture("packages/client/src/entry.test.ts", source);
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain(
      "eslint-plugin-vitest(require-test-timeout)",
    );
  });

  it.each([
    ["declarations", "export function connect() { return true; }\n"],
    ["async declarations", "export async function connect() { return true; }\n"],
    [
      "nested declarations",
      "export function connect() { return ready(); function ready() { return true; } }\n",
    ],
    ["arrow functions", "export const connect = () => true;\n"],
    ["async arrow functions", "export const connect = async () => true;\n"],
    [
      "callbacks",
      "export const statuses = [true].map(function (connected) { return connected; });\n",
    ],
    ["methods", "export const client = { connect() { return true; } };\n"],
  ])("allows function style for %s", (_kind, source) => {
    const result = lintFixture("packages/client/src/entry.ts", source);
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain("eslint(func-style)");
  });

  it.each([
    ["anonymous expressions", "export const connect = function () { return true; };\n"],
    ["named expressions", "export const connect = function ready() { return true; };\n"],
    ["async expressions", "export const connect = async function () { return true; };\n"],
  ])("keeps function style warnings for %s", (_kind, source) => {
    const result = lintFixture("packages/client/src/entry.ts", source);
    expect(result.status).toBe(0);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({ code: "eslint(func-style)", severity: "warning" }),
    );
  });

  it.each([
    ["top-level calls", "export const result = connect();\nfunction connect() { return true; }\n"],
    [
      "nested helpers",
      "export function connect() { return ready(); function ready() { return true; } }\n",
    ],
    [
      "async declarations",
      "export const result = connect();\nasync function connect() { return true; }\n",
    ],
    [
      "mutual recursion",
      "export function first(ready: boolean): boolean { return ready || second(true); }\nfunction second(ready: boolean): boolean { return ready || first(true); }\n",
    ],
  ])("allows hoisted function declarations for %s", (_kind, source) => {
    const result = lintFixture("packages/server/src/entry.ts", source);
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain(
      "eslint(no-use-before-define)",
    );
  });

  it.each([
    [
      "classes",
      "export const client = new Client();\nclass Client { connect() { return true; } }\n",
    ],
    [
      "classes in outer scopes",
      "export function connect() { return new Client(); }\nclass Client { connect() { return true; } }\n",
    ],
    ["arrow functions", "export const result = connect();\nconst connect = () => true;\n"],
    [
      "function expressions",
      "export const result = connect();\nconst connect = function () { return true; };\n",
    ],
    ["variables", "export const result = ready;\nconst ready = true;\n"],
    [
      "variables in outer scopes",
      "export function connect() { return ready; }\nconst ready = true;\n",
    ],
  ])("keeps early use warnings for %s", (_kind, source) => {
    const result = lintFixture("packages/server/src/entry.ts", source);
    expect(result.status).toBe(0);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({ code: "eslint(no-use-before-define)", severity: "warning" }),
    );
  });

  it.each(["packages/app/app/session/[id].tsx", "packages/app/src/components/Button.tsx"])(
    "allows mobile styles declared below the component in %s",
    (filename) => {
      const result = lintFixture(
        filename,
        'import { View } from "react-native";\nexport function Screen() { return <View style={styles.container} />; }\nconst styles = { container: { flex: 1 } };\n',
      );
      expect(result.status).toBe(0);
      expect(result.diagnostics.map(({ code }) => code)).not.toContain(
        "eslint(no-use-before-define)",
      );
    },
  );

  it.each([
    ["module scope", "export const result = styles;\nconst styles = {};\n"],
    [
      "component scope",
      "export function Screen() { const result = styles; const styles = {}; return result; }\n",
    ],
    [
      "class declarations",
      "export function Screen() { return new Styles(); }\nclass Styles { color = 'red'; }\n",
    ],
  ])("keeps mobile early use warnings for %s", (_kind, source) => {
    const result = lintFixture("packages/app/app/entry.tsx", source);
    expect(result.status).toBe(0);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({ code: "eslint(no-use-before-define)", severity: "warning" }),
    );
  });

  it.each([
    [
      "constructors",
      "export class Client { readonly providerId: string; constructor(providerId: string) { this.providerId = providerId; } }\n",
    ],
    ["properties", 'export class Client { readonly providerId = "claude"; }\n'],
    ["methods", "export class Client { connect() { return this; } }\n"],
    [
      "accessors",
      "export class Client { get connected() { return true; } set connected(value: boolean) { void value; } }\n",
    ],
    [
      "readonly parameter properties",
      "export class Client { constructor(readonly providerId: string) {} }\n",
    ],
    [
      "public parameter properties",
      "export class Client { constructor(public providerId: string) {} }\n",
    ],
    [
      "private members",
      "export class Client { private connected = false; get isConnected() { return this.connected; } }\n",
    ],
    [
      "protected members",
      "export class Client { protected connected = false; get isConnected() { return this.connected; } }\n",
    ],
    [
      "private fields",
      "export class Client { #connected = false; get isConnected() { return this.#connected; } }\n",
    ],
  ])("allows class accessibility for %s", (_kind, source) => {
    const result = lintFixture("packages/client/src/entry.ts", source);
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain(
      "typescript-eslint(explicit-member-accessibility)",
    );
  });

  it.each([
    [
      "constructors",
      "export class Client { readonly providerId: string; public constructor(providerId: string) { this.providerId = providerId; } }\n",
    ],
    ["properties", 'export class Client { public readonly providerId = "claude"; }\n'],
    ["methods", "export class Client { public connect() { return this; } }\n"],
    ["accessors", "export class Client { public get connected() { return true; } }\n"],
    [
      "readonly parameter properties",
      "export class Client { constructor(public readonly providerId: string) {} }\n",
    ],
  ])("keeps redundant public modifier warnings for %s", (_kind, source) => {
    const result = lintFixture("packages/client/src/entry.ts", source);
    expect(result.status).toBe(0);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "typescript-eslint(explicit-member-accessibility)",
        severity: "warning",
      }),
    );
  });

  it.each([
    "packages/web/src/entry.tsx",
    "packages/app/src/entry.tsx",
    "packages/web/src/entry.jsx",
  ])("allows JSX in %s", (filename) => {
    const result = lintFixture(filename, "export function Status() { return <span />; }\n");
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain(
      "eslint-plugin-react(jsx-filename-extension)",
    );
  });

  it("keeps JSX filename warnings for unsupported extensions", () => {
    const result = lintFixture(
      "packages/web/src/entry.js",
      "export function Status() { return <span />; }\n",
    );
    expect(result.status).toBe(0);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "eslint-plugin-react(jsx-filename-extension)",
        severity: "warning",
      }),
    );
  });

  const RENDERER_JSX_LIMIT = 8;
  const DEPTH_WITH_EXTRA_WRAPPER = RENDERER_JSX_LIMIT + 1;

  it.each([
    ["packages/web/src/components/Panel.tsx", RENDERER_JSX_LIMIT, [DEPTH_WITH_EXTRA_WRAPPER]],
    ["packages/web/src/components/Panel.jsx", RENDERER_JSX_LIMIT, [DEPTH_WITH_EXTRA_WRAPPER]],
    ["packages/app/app/panel.tsx", RENDERER_JSX_LIMIT, [DEPTH_WITH_EXTRA_WRAPPER]],
    ["packages/app/src/components/Panel.tsx", RENDERER_JSX_LIMIT, [DEPTH_WITH_EXTRA_WRAPPER]],
    ["packages/cast/src/Panel.tsx", 2, [RENDERER_JSX_LIMIT, DEPTH_WITH_EXTRA_WRAPPER]],
  ])("checks the JSX nesting limit in %s", (filename, limit, warnedDepths) => {
    const workspaceList =
      "<main><section><ul><li><p><span><em><small><strong /></small></em></span></p></li></ul></section></main>";
    const result = lintFixture(
      filename,
      `export const WorkspaceList = () => (${workspaceList});\nexport const WorkspacePanel = () => (<div>${workspaceList}</div>);\n`,
    );
    expect(result.status).toBe(0);
    expect(
      result.diagnostics
        .filter(
          ({ code, severity }) =>
            code === "eslint-plugin-react(jsx-max-depth)" && severity === "warning",
        )
        .map(({ message }) => message)
        .sort(),
    ).toEqual(
      warnedDepths.map(
        (depth) => `JSX nesting depth of ${depth} exceeds the configured maximum of ${limit}`,
      ),
    );
  });

  it.each([
    [
      "scalar selection",
      "packages/protocol/src/entry.ts",
      'export function scheme(tls: boolean) { return tls ? "wss" : "ws"; }\n',
    ],
    [
      "template expressions",
      "packages/client/src/entry.ts",
      'export function endpoint(tls: boolean) { return `${tls ? "wss" : "ws"}://localhost/ws`; }\n',
    ],
    [
      "optional object fields",
      "packages/server/src/entry.ts",
      "export function options(token?: string) { return { ...(token ? { token } : {}) }; }\n",
    ],
    [
      "JSX rendering",
      "packages/web/src/entry.tsx",
      'export function Status({ connected }: { connected: boolean }) { return <span>{connected ? "online" : "offline"}</span>; }\n',
    ],
  ])("allows simple ternaries for %s", (_kind, filename, source) => {
    const result = lintFixture(filename, source);
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain("eslint(no-ternary)");
  });

  it("keeps nested ternary warnings", () => {
    const result = lintFixture(
      "packages/protocol/src/nested.ts",
      'export function label(primary: boolean, secondary: boolean) { return primary ? "primary" : secondary ? "secondary" : "idle"; }\n',
    );
    expect(result.status).toBe(0);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({ code: "eslint(no-nested-ternary)", severity: "warning" }),
    );
  });

  it.each([
    ["a web component", "packages/web/src/entry.tsx"],
    ["a mobile component", "packages/app/src/components/entry.tsx"],
    ["a mobile route", "packages/app/app/entry.tsx"],
  ])("allows nested ternaries in %s", (_kind, filename) => {
    const result = lintFixture(
      filename,
      'export function label(primary: boolean, secondary: boolean) { return primary ? "primary" : secondary ? "secondary" : "idle"; }\n',
    );
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain("eslint(no-nested-ternary)");
  });

  it("keeps nested ternary warnings in renderer logic outside JSX files", () => {
    const result = lintFixture(
      "packages/web/src/label.ts",
      'export function label(primary: boolean, secondary: boolean) { return primary ? "primary" : secondary ? "secondary" : "idle"; }\n',
    );
    expect(result.status).toBe(0);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({ code: "eslint(no-nested-ternary)", severity: "warning" }),
    );
  });

  it.each([
    [
      "early return",
      "export function connect(ready: boolean) { if (ready) return true; return false; }\n",
    ],
    [
      "if and else",
      "export function connect(ready: boolean) { if (ready) return true; else return false; }\n",
    ],
    [
      "for of",
      "export function apply(items: number[]) { for (const item of items) applyOne(item); }\n",
    ],
    [
      "while",
      "export function drain(remaining: number) { while (remaining > 0) remaining -= 1; return remaining; }\n",
    ],
    [
      "nested if",
      "export function connect(ready: boolean) { if (ready) if (ready) return true; return false; }\n",
    ],
  ])("allows a single-line body for %s", (_kind, source) => {
    const result = lintFixture("packages/server/src/entry.ts", source);
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain("eslint(curly)");
  });

  it.each([
    [
      "if",
      "export function connect(ready: boolean) {\n  if (ready)\n    return true;\n  return false;\n}\n",
    ],
    [
      "for of",
      "export function apply(items: number[]) {\n  for (const item of items)\n    applyOne(item);\n}\n",
    ],
  ])("keeps multi-line body warnings for %s", (_kind, source) => {
    const result = lintFixture("packages/server/src/entry.ts", source);
    expect(result.status).toBe(0);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({ code: "eslint(curly)", severity: "warning" }),
    );
  });

  it.each([
    ["values", 'export const sessionId = "session";\nexport const providerId = "claude";\n'],
    ["functions", "export function connect() {}\nexport function disconnect() {}\n"],
    ["types", "export type SessionId = string;\nexport type ProviderId = string;\n"],
    [
      "classes",
      "export class Client { connect() { return this; } }\nexport class Driver { connect() { return this; } }\n",
    ],
    [
      "values with derived types",
      'export const session = { id: "session" };\nexport type Session = typeof session;\n',
    ],
    [
      "re-exports",
      'export { Client } from "./client.js";\nexport { Driver } from "./driver.js";\n',
    ],
  ])("allows separate named exports for %s", (_kind, source) => {
    const result = lintFixture("packages/protocol/src/entry.ts", source);
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain(
      "eslint-plugin-import(group-exports)",
    );
  });

  it("rejects duplicate exported declarations", () => {
    const result = lintFixture(
      "packages/protocol/src/duplicate.ts",
      'export const sessionId = "session";\nexport const sessionId = "other";\n',
    );
    expect(result.status).toBe(1);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({
        severity: "error",
        message: "Identifier `sessionId` has already been declared",
      }),
    );
  });

  it.each([
    [
      "types and functions",
      'export type Options = { endpoint?: string };\nconst defaultEndpoint = "ws://localhost";\nexport function endpoint(options: Options) { return options.endpoint ?? defaultEndpoint; }\n',
    ],
    [
      "classes and private helpers",
      "export class Client { connect() { return isReady(); } }\nfunction isReady() { return true; }\n",
    ],
  ])("allows %s to be declared alongside private code", (_kind, source) => {
    const result = lintFixture("entry.ts", source);
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain(
      "eslint-plugin-import(exports-last)",
    );
  });

  it.each([
    "packages/server/src/entry.ts",
    "packages/server/src/server/entry.test.ts",
    "packages/cli/src/entry.ts",
    "packages/desktop/src/main.ts",
    "packages/desktop/bridge.ts",
    "scripts/check.ts",
    "scripts/check.test.ts",
    "packages/cast/vite.config.ts",
    "packages/web/vite.config.ts",
  ])("allows Node built-in imports in %s", (filename) => {
    const result = lintFixture(
      filename,
      'import path from "node:path";\nexport const root = path.resolve(".");\n',
    );
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain(
      "eslint-plugin-import(no-nodejs-modules)",
    );
  });

  it("allows Node built-in requires in the Metro config", () => {
    const result = lintFixture(
      "packages/app/metro.config.cjs",
      'const path = require("path");\nmodule.exports = path.resolve(".");\n',
    );
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain(
      "eslint-plugin-import(no-nodejs-modules)",
    );
  });

  it.each([
    "packages/web/src/entry.ts",
    "packages/app/src/entry.ts",
    "packages/protocol/src/entry.ts",
    "packages/client/src/entry.ts",
    "packages/cast/src/entry.ts",
    "packages/cast/demo/main.ts",
    "packages/serverish/src/entry.ts",
    "packages/web/src/vite.config.ts",
    "packages/desktop/src/renderer.ts",
  ])("keeps Node built-in import warnings in %s", (filename) => {
    const result = lintFixture(
      filename,
      'import path from "node:path";\nexport const root = path.resolve(".");\n',
    );
    expect(result.status).toBe(0);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "eslint-plugin-import(no-nodejs-modules)",
        severity: "warning",
      }),
    );
  });

  it.each([
    ["packages/server/src/config.ts", 0],
    ["packages/desktop/src/main.ts", 0],
    ["packages/desktop/bridge.ts", 0],
    ["packages/cast/vite.config.ts", 0],
    ["scripts/check.test.ts", 0],
    ["packages/web/src/entry.ts", 1],
    ["packages/app/src/entry.ts", 1],
    ["packages/desktop/src/renderer.ts", 1],
    ["packages/client/src/entry.ts", 1],
    ["packages/protocol/src/entry.ts", 1],
    ["packages/cast/demo/main.ts", 1],
  ])("checks direct environment access in %s", (filename, warningCount) => {
    const result = lintFixture(
      filename,
      "export const listenPort = process.env.SUPAPLANE_LISTEN_PORT;\n",
    );
    expect(result.status).toBe(0);
    expect(
      result.diagnostics.filter(
        ({ code, severity }) =>
          code === "eslint-plugin-node(no-process-env)" && severity === "warning",
      ),
    ).toHaveLength(warningCount);
  });

  it("allows seven positional arguments in Cast geometry", () => {
    const result = lintFixture(
      "packages/cast/src/geometry.ts",
      "export function crease(arm: number, shoulder: number, control: number, hand: number, gap: number, side: number, centre: number) { return arm + shoulder + control + hand + gap + side + centre; }\n",
    );
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain("eslint(max-params)");
  });

  it("keeps parameter-count warnings for an eighth Cast argument", () => {
    const result = lintFixture(
      "packages/cast/src/geometry.ts",
      "export function crease(arm: number, shoulder: number, control: number, hand: number, gap: number, side: number, centre: number, extra: number) { return arm + shoulder + control + hand + gap + side + centre + extra; }\n",
    );
    expect(result.status).toBe(0);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({ code: "eslint(max-params)", severity: "warning" }),
    );
  });

  it.each([
    [
      "three parameters",
      0,
      "export function connect(host: string, port: number, token: string) { return { host, port, token }; }\n",
    ],
    [
      "four parameters",
      1,
      "export function connect(host: string, port: number, token: string, timeout: number) { return { host, port, token, timeout }; }\n",
    ],
  ])("checks parameter count outside Cast for %s", (_kind, warningCount, source) => {
    const result = lintFixture("packages/server/src/entry.ts", source);
    expect(result.status).toBe(0);
    expect(
      result.diagnostics.filter(
        ({ code, severity }) => code === "eslint(max-params)" && severity === "warning",
      ),
    ).toHaveLength(warningCount);
  });

  it.each([
    "packages/cast/src/geometry.ts",
    "packages/cast/demo/main.ts",
    "packages/cast/src/rig.test.ts",
  ])("allows short coordinate identifiers in %s", (filename) => {
    const result = lintFixture(
      filename,
      "export function distance(x: number, y: number) { return Math.hypot(x, y); }\n",
    );
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain("eslint(id-length)");
  });

  it.each([
    ["packages/server/src/entry.test.ts", 0],
    ["packages/server/src/entry.spec.ts", 0],
    ["packages/server/src/entry.ts", 2],
  ])("checks identifier length in %s", (filename, warningCount) => {
    const result = lintFixture(
      filename,
      "export function versions(events: { v: number }[]): number[] { return events.map((e) => e.v); }\n",
    );
    expect(result.status).toBe(0);
    expect(
      result.diagnostics.filter(
        ({ code, severity }) => code === "eslint(id-length)" && severity === "warning",
      ),
    ).toHaveLength(warningCount);
  });

  it.each(["packages/server/src/entry.ts", "packages/castaway/entry.ts"])(
    "keeps short identifier warnings outside Cast in %s",
    (filename) => {
      const result = lintFixture(
        filename,
        "export function distance(x: number, y: number) { return Math.hypot(x, y); }\n",
      );
      expect(result.status).toBe(0);
      expect(result.diagnostics).toContainEqual(
        expect.objectContaining({ code: "eslint(id-length)", severity: "warning" }),
      );
    },
  );

  it("allows conventional TypeScript type parameters", () => {
    const result = lintFixture(
      "packages/client/src/entry.ts",
      "export type EventValue<T, K extends keyof T, E extends T[K]> = E;\n",
    );
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain("eslint(id-length)");
  });

  it("allows the store selector name s", () => {
    const result = lintFixture(
      "packages/app/src/entry.ts",
      "export function selectStatus(read: (s: { status: string }) => string): string {\n  return read((s) => s.status);\n}\n",
    );
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain("eslint(id-length)");
  });

  it.each([
    "packages/cast/src/geometry.ts",
    "packages/cast/demo/main.ts",
    "packages/cast/src/rig.test.ts",
  ])("allows numeric coefficients in %s", (filename) => {
    const result = lintFixture(
      filename,
      "export function scale(radius: number) { return radius * 0.38; }\n",
    );
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain("eslint(no-magic-numbers)");
  });

  it.each(["packages/server/src/entry.ts", "packages/castaway/entry.ts"])(
    "keeps numeric literal warnings in production outside Cast in %s",
    (filename) => {
      const result = lintFixture(
        filename,
        "export function scale(radius: number) { return radius * 0.38; }\n",
      );
      expect(result.status).toBe(0);
      expect(result.diagnostics).toContainEqual(
        expect.objectContaining({ code: "eslint(no-magic-numbers)", severity: "warning" }),
      );
    },
  );

  it.each([
    ["zero", "export function isFirst(index: number) { return index === 0; }\n"],
    ["one", "export function next(index: number) { return index + 1; }\n"],
    ["two", "export function half(value: number) { return value / 2; }\n"],
    ["negative one", "export function last(items: string[]) { return items[items.length - 1]; }\n"],
  ])("allows the trivial numeric literal %s", (_kind, source) => {
    const result = lintFixture("packages/server/src/entry.ts", source);
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain("eslint(no-magic-numbers)");
  });

  it("keeps numeric literal warnings for meaningful values", () => {
    const result = lintFixture(
      "packages/server/src/entry.ts",
      "export function closeSocket(code: number = 1008) { return code; }\n",
    );
    expect(result.status).toBe(0);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({ code: "eslint(no-magic-numbers)", severity: "warning" }),
    );
  });

  it("allows a named constant at a call site and keeps the inline literal warning", () => {
    const named = lintFixture(
      "packages/server/src/entry.ts",
      `const CLOSE_CODE = 1008;
export function closeSocket(socket: { close: (code: number, reason: string) => void }): void {
  socket.close(CLOSE_CODE, "policy");
}
`,
    );
    const inline = lintFixture(
      "packages/server/src/entry.ts",
      `export function closeSocket(socket: { close: (code: number, reason: string) => void }): void {
  socket.close(1008, "policy");
}
`,
    );

    expect(named.status).toBe(0);
    expect(named.diagnostics.map(({ code }) => code)).not.toContain("eslint(no-magic-numbers)");
    expect(inline.status).toBe(0);
    expect(inline.diagnostics).toContainEqual(
      expect.objectContaining({ code: "eslint(no-magic-numbers)", severity: "warning" }),
    );
  });

  it.each(["packages/web/src/components/entry.tsx", "packages/app/src/components/entry.tsx"])(
    "allows a named constant in a renderer JSX expression and keeps the inline warning in %s",
    (filename) => {
      const named = lintFixture(
        filename,
        `const ICON_SIZE = 26;
const COMPACT_ICON_SIZE = 20;
export function Icon({ largeText }: { largeText: boolean }) {
  return <span data-size={largeText ? ICON_SIZE : COMPACT_ICON_SIZE} />;
}
`,
      );
      const inline = lintFixture(
        filename,
        `export function Icon({ largeText }: { largeText: boolean }) {
  return <span data-size={largeText ? 26 : 20} />;
}
`,
      );

      expect(named.status).toBe(0);
      expect(named.diagnostics.map(({ code }) => code)).not.toContain("eslint(no-magic-numbers)");
      expect(inline.status).toBe(0);
      expect(inline.diagnostics).toContainEqual(
        expect.objectContaining({ code: "eslint(no-magic-numbers)", severity: "warning" }),
      );
    },
  );

  it.each(["packages/cast/src/geometry.ts", "packages/cast/src/rig.test.ts"])(
    "keeps correctness errors in %s",
    (filename) => {
      const result = lintFixture(filename, "const unused = 1;\ndebugger;\n");
      expect(result.status).toBe(1);
      expect(result.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: "eslint(no-unused-vars)", severity: "error" }),
          expect.objectContaining({ code: "eslint(no-debugger)", severity: "error" }),
        ]),
      );
    },
  );

  it.each(
    (
      [
        [
          "discriminator-first messages",
          'export const message = { type: "tool.start", input: {} };\n',
        ],
        ["time ranges", "export const range = { start: 1000, end: 1500 };\n"],
        [
          "nested objects",
          'export const event = { time: { start: 1000, end: 1500 }, status: "done" };\n',
        ],
      ] as const
    ).flatMap(([kind, source]) =>
      ["entry.ts", "entry.test.ts"].map((filename) => [kind, filename, source] as const),
    ),
  )("allows intentional key ordering for %s in %s", (_kind, filename, source) => {
    const result = lintFixture(filename, source);
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain("eslint(sort-keys)");
  });

  it.each(["entry.ts", "entry.test.ts"])("rejects duplicate object keys in %s", (filename) => {
    const result = lintFixture(
      filename,
      'export const message = { type: "start", type: "end" };\n',
    );
    expect(result.status).toBe(1);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({ code: "eslint(no-dupe-keys)", severity: "error" }),
    );
  });

  it.each([
    ["value declarations", "entry.ts", 'export const sessionId = "session";\n'],
    ["function declarations", "entry.ts", "export function connect() {}\n"],
    ["class declarations", "entry.ts", "export class Client { connect() { return this; } }\n"],
    ["type declarations", "entry.ts", "export type SessionId = string;\n"],
    ["re-exports", "entry.ts", 'export { Client } from "./client.js";\n'],
    ["test helpers", "helper.test.ts", "export function createClient() {}\n"],
  ])("allows named exports for %s", (_kind, filename, source) => {
    const result = lintFixture(filename, source);
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain(
      "eslint-plugin-import(no-named-export)",
    );
  });

  it.each([
    ["packages/cli/src/commands/daemon.ts", "export function registerDaemon(): void {}\n"],
    [
      "packages/web/src/components/ConnectionBanner.tsx",
      "export function ConnectionBanner() { return <div>Disconnected</div>; }\n",
    ],
  ])("allows a single named export in %s", (filename, source) => {
    const result = lintFixture(filename, source);
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain(
      "eslint-plugin-import(prefer-default-export)",
    );
  });

  it.each([
    ["packages/app/app/index.tsx", "export default function Home() { return <div />; }\n"],
    [
      "packages/app/app/session/[id].tsx",
      "export default function Session() { return <div />; }\n",
    ],
    ["packages/web/vite.config.ts", "export default {};\n"],
    ["packages/server/vitest.config.ts", "export default {};\n"],
    ["packages/web/postcss.config.mjs", "export default {};\n"],
  ])("allows framework default exports in %s", (filename, source) => {
    const result = lintFixture(filename, source);
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain(
      "eslint-plugin-import(no-default-export)",
    );
  });

  it("warns about default exports in ordinary mobile source", () => {
    const result = lintFixture(
      "packages/app/src/components/Panel.tsx",
      "export default function Panel() { return <div />; }\n",
    );
    expect(result.status).toBe(0);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "eslint-plugin-import(no-default-export)",
        severity: "warning",
      }),
    );
  });

  it("allows production module initialisation without test setup warnings", () => {
    const result = lintFixture("entry.ts", "initialise();\n");
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain(
      "eslint-plugin-jest(require-hook)",
    );
  });

  it.each(
    ["test", "spec"].flatMap((suffix) =>
      ["ts", "tsx", "js", "jsx"].map((ext) => `${suffix}.${ext}`),
    ),
  )("keeps test setup warnings in %s files", (extension) => {
    const result = lintFixture(`setup.${extension}`, "initialise();\n");
    expect(result.diagnostics.map(({ code }) => code)).toContain(
      "eslint-plugin-jest(require-hook)",
    );
  });

  it("allows explicit Vitest API imports", () => {
    const result = lintFixture(
      "packages/server/src/entry.test.ts",
      'import { describe, expect, it } from "vitest";\ndescribe("entry", () => { it("works", () => { expect(true).toBe(true); }); });\n',
    );
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain(
      "eslint-plugin-vitest(no-importing-vitest-globals)",
    );
  });

  it.each(["test", "spec"])("allows toEqual in .%s.ts files", (suffix) => {
    const result = lintFixture(
      `packages/server/src/entry.${suffix}.ts`,
      `
import { expect, it } from "vitest";

it("compares mapped events", () => {
  const event = { type: "ready" };
  expect([event]).toEqual([{ type: "ready" }]);
});
`,
    );
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain(
      "eslint-plugin-jest(prefer-strict-equal)",
    );
  });

  it.each(["test", "spec"])("allows awaiting values inside expect in .%s.ts files", (suffix) => {
    const result = lintFixture(
      `packages/server/src/entry.${suffix}.ts`,
      `
import { expect, it } from "vitest";

it("reads the stored value", async () => {
  const value = Promise.resolve("ready");
  expect(await value).toBe("ready");
});
`,
    );
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain(
      "eslint-plugin-jest(prefer-expect-resolves)",
    );
  });

  it("allows Vitest setup and teardown hooks", () => {
    const result = lintFixture(
      "packages/server/src/entry.test.ts",
      `
import { afterEach, beforeEach, expect, it } from "vitest";
import { createFixture } from "./fixture.js";

const fixture = createFixture();
beforeEach(() => fixture.start());
afterEach(() => fixture.stop());
it("starts the fixture", () => {
  expect(fixture.started).toBe(true);
});
`,
    );
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain(
      "eslint-plugin-jest(no-hooks)",
    );
  });

  it("allows multiple assertions about the same fixture", () => {
    const result = lintFixture(
      "packages/server/src/entry.test.ts",
      `
import { expect, it } from "vitest";

it("reports the rejected request", () => {
  const response = {
    status: 400,
    code: "invalid_request",
    message: "Invalid request",
    retryable: false,
    result: null,
    requestId: "request-1",
  };
  expect(response.status).toBe(400);
  expect(response.code).toBe("invalid_request");
  expect(response.message).toBe("Invalid request");
  expect(response.retryable).toBe(false);
  expect(response.result).toBeNull();
  expect(response.requestId).toBe("request-1");
});
`,
    );
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain(
      "eslint-plugin-jest(max-expects)",
    );
  });

  it.each([
    [
      "cleanup after assertions",
      "entry.test.ts",
      `import { close, read } from "./fixture.js";
it("reads the fixture", () => {
  expect(read()).toBe(true);
  close();
});
`,
    ],
    [
      "assertions inside a loop",
      "entry.spec.ts",
      `import { values } from "./fixture.js";
it("checks fixture values", () => {
  for (const value of values) {
    expect(value).toBe(true);
  }
});
`,
    ],
  ])("allows %s", (_kind, filename, source) => {
    const result = lintFixture(
      `packages/server/src/${filename}`,
      `import { expect, it } from "vitest";\n${source}`,
    );
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain(
      "eslint-plugin-jest(prefer-ending-with-an-expect)",
    );
  });

  it.each(["entry.test.ts", "entry.spec.ts"])(
    "allows an imported function name as a suite title in %s",
    (filename) => {
      const result = lintFixture(
        `packages/server/src/${filename}`,
        `import { describe, expect, it } from "vitest";
import { sanitizeCwd } from "./handle-store.js";

describe("sanitizeCwd", () => {
  it("replaces path separators", () => {
    expect(sanitizeCwd("a/b")).toBe("a-b");
  });
});
`,
      );
      expect(result.status).toBe(0);
      expect(result.diagnostics.map(({ code }) => code)).not.toContain(
        "eslint-plugin-vitest(prefer-describe-function-title)",
      );
    },
  );

  it.each([
    ["a top-level suite", 'describe("WorktreeService", () => {});', false],
    [
      "a nested suite",
      'describe("worktree service", () => { describe("Create", () => {}); });',
      true,
    ],
    ["an individual test", 'it("Creates a worktree", () => {});', true],
  ])("checks title casing for %s", (_kind, source, warns) => {
    const result = lintFixture(
      "packages/server/src/suite-title.test.ts",
      `import { describe, it } from "vitest";\n${source}`,
    );
    expect(
      result.diagnostics.some(
        ({ code, severity }) =>
          code === "eslint-plugin-jest(prefer-lowercase-title)" && severity === "warning",
      ),
    ).toBe(warns);
  });

  it.each(["entry.test.ts", "entry.spec.ts"])(
    "allows exact Boolean assertions in %s",
    (filename) => {
      const result = lintFixture(
        `packages/server/src/${filename}`,
        `import { expect, it } from "vitest";
import { isReady } from "./fixture.js";

it("reports readiness as a Boolean", () => {
  expect(isReady("configured")).toBe(true);
  expect(isReady("unconfigured")).toBe(false);
});
`,
      );
      expect(result.status).toBe(0);
      const codes = result.diagnostics.map(({ code }) => code);
      expect(codes).not.toContain("eslint-plugin-vitest(prefer-to-be-truthy)");
      expect(codes).not.toContain("eslint-plugin-vitest(prefer-to-be-falsy)");
    },
  );

  it("warns when a switch has no default", () => {
    const result = lintFixture(
      "packages/server/src/open-switch.ts",
      `export function label(kind: "branch" | "pr"): string {
  switch (kind) {
    case "branch":
      return "branch";
    case "pr":
      return "pr";
  }
}
`,
    );
    expect(result.status).toBe(0);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({ code: "eslint(default-case)", severity: "warning" }),
    );
  });

  it("allows a switch that closes with a default", () => {
    const result = lintFixture(
      "packages/server/src/closed-switch.ts",
      `export function label(kind: "branch" | "pr"): string {
  switch (kind) {
    case "branch":
      return "branch";
    case "pr":
      return "pr";
    default: {
      const unexpected: never = kind;
      return unexpected;
    }
  }
}
`,
    );
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain("eslint(default-case)");
  });

  it("uses toHaveBeenCalledOnce for a single call and keeps toHaveBeenCalledTimes for other counts", () => {
    const result = lintFixture(
      "packages/client/src/called-once.test.ts",
      `import { describe, expect, test, vi } from "vitest";

describe("call counts", () => {
  test("counts callbacks", () => {
    const notify = vi.fn<() => void>();
    expect(notify).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledTimes(2);
  });
});
`,
    );

    expect(result.status).toBe(0);
    const codes = result.diagnostics.map(({ code }) => code);
    expect(codes).not.toContain("eslint-plugin-vitest(prefer-called-times)");
    expect(
      codes.filter((code) => code === "eslint-plugin-vitest(prefer-called-once)"),
    ).toHaveLength(1);
  });

  it("rejects focused tests", () => {
    const result = lintFixture(
      "focused.test.ts",
      'import { it } from "vitest";\nit.only("focused", () => {});\n',
    );
    expect(result.status).toBe(1);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "eslint-plugin-jest(no-focused-tests)",
        severity: "error",
      }),
    );
  });

  it("warns when a button has no type", () => {
    const result = lintFixture(
      "packages/web/src/components/bare-button.tsx",
      "export const Bare = () => <button>Save</button>;\n",
    );
    expect(result.status).toBe(0);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "eslint-plugin-react(button-has-type)",
        severity: "warning",
      }),
    );
  });

  it.each(["button", "submit", "reset"])("allows an explicit button type %s", (type) => {
    const result = lintFixture(
      "packages/web/src/components/typed-button.tsx",
      `export const Typed = () => <button type="${type}">Save</button>;\n`,
    );
    expect(result.status).toBe(0);
    expect(result.diagnostics.map(({ code }) => code)).not.toContain(
      "eslint-plugin-react(button-has-type)",
    );
  });

  it("warns when a button type is a dynamic expression", () => {
    const result = lintFixture(
      "packages/web/src/components/dynamic-button.tsx",
      'export const Typed = (type: "button" | "submit") => <button type={type}>Save</button>;\n',
    );
    expect(result.status).toBe(0);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "eslint-plugin-react(button-has-type)",
        severity: "warning",
      }),
    );
  });

  it.each(["packages/web/src/state/entry.ts", "packages/app/src/components/entry.tsx"])(
    "allows the explicit double negation in %s",
    (filename) => {
      const result = lintFixture(
        filename,
        `export function hasDraft(draft: string | undefined): boolean {
  return !!draft?.trim();
}
`,
      );
      expect(result.status).toBe(0);
      expect(result.diagnostics.map(({ code }) => code)).not.toContain(
        "eslint(no-implicit-coercion)",
      );
    },
  );

  it("keeps the number and string coercion warnings", () => {
    const result = lintFixture(
      "packages/server/src/coerce.ts",
      `export function coerce(value: string): { count: number; text: string } {
  const count = +value;
  const text = "" + value;
  return { count, text };
}
`,
    );
    expect(result.status).toBe(0);
    const coercions = result.diagnostics
      .filter(({ code }) => code === "eslint(no-implicit-coercion)")
      .map(({ message }) => message)
      .sort();
    expect(coercions).toEqual([
      "Unexpected implicit coercion to number",
      "Unexpected implicit coercion to string",
    ]);
  });

  it.each([
    "entry.ts",
    "entry.test.ts",
    "packages/server/src/entry.ts",
    "scripts/check.test.ts",
    "packages/app/metro.config.cjs",
  ])("keeps error rules active in %s", (filename) => {
    const result = lintFixture(filename, "const unused = 1;\ndebugger;\n");
    expect(result.status).toBe(1);
    expect(result.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "eslint(no-unused-vars)", severity: "error" }),
        expect.objectContaining({ code: "eslint(no-debugger)", severity: "error" }),
      ]),
    );
  });
});
