import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SessionMetadataStore } from "./session-metadata.js";

describe("session metadata", () => {
  let home: string;
  let store: SessionMetadataStore;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "session-metadata-"));
    store = new SessionMetadataStore(home);
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  it("merges renderer updates and preserves read watermarks across daemon restarts", () => {
    expect(store.request({})).toEqual({ reads: {}, archives: {} });
    store.request({ reads: { one: 12, two: 9 }, legacy: { one: 12 } });
    store.request({
      reads: { one: 10, three: 20 },
      archives: { two: { version: 9, hidden: true } },
    });
    expect(new SessionMetadataStore(home).request({})).toEqual({
      reads: { one: 12, two: 9, three: 20 },
      archives: { one: { version: 12, hidden: true }, two: { version: 9, hidden: true } },
    });
  });

  it("prevents stale restores and replayed browser imports from overriding decisions", () => {
    const change = (version: number, hidden: boolean) =>
      store.request({ archives: { run: { version, hidden } } }).archives.run;
    change(10, true);
    expect(change(9, false)).toEqual({ version: 10, hidden: true });
    change(10, false);
    store = new SessionMetadataStore(home);
    expect(store.request({ legacy: { run: 10 } }).archives.run).toEqual({
      version: 10,
      hidden: false,
    });
    expect(change(10, true)).toEqual({ version: 10, hidden: true });
    expect(change(11, false)).toEqual({ version: 11, hidden: false });
  });

  it("rejects malformed patches atomically and leaves invalid files untouched", () => {
    expect(() => store.request({ reads: { one: 10, two: -1 } })).toThrow();
    expect(() => store.request({ archives: { run: { version: 0.5, hidden: true } } })).toThrow();
    expect(() => store.request({ reads: { constructor: 5 } })).toThrow();
    expect(store.request({}).reads).toEqual({});
    const file = join(home, "session-metadata.json");
    writeFileSync(file, "{");
    expect(() => new SessionMetadataStore(home).request({ reads: { run: 12 } })).toThrow();
    expect(readFileSync(file, "utf8")).toBe("{");
  });
});
