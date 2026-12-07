import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PALETTES } from "../packages/cast/src/palettes.js";

const tokens = readFileSync(new URL("../docs/fold-tokens.css", import.meta.url), "utf8");

describe("Fold Cast palette", () => {
  it.each([
    ["bg", "ink"],
    ["body", "passenger-cream"],
    ["gap", "ink"],
    ["face", "ink"],
    ["fx", "signal"],
    ["rig", "signal-deep"],
  ] as const)("keeps the SVG %s colour in sync with the Fold %s token", (role, token) => {
    expect(tokens).toContain(`--fold-${token}: ${PALETTES.fold[role].toLowerCase()};`);
  });
});
