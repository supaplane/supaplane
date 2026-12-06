import { Virtualizer } from "@tanstack/react-virtual";
import { describe, expect, it } from "vitest";
import type { TranscriptEntry } from "../state/workbench.js";
import { createTranscriptMeasurements } from "./transcript-measurements.js";

function message(id: string, text = id): TranscriptEntry {
  return { id, kind: "message", text, ts: 1 };
}

function virtualizer(
  options: ReturnType<ReturnType<typeof createTranscriptMeasurements>>,
  count: number,
) {
  return new Virtualizer<HTMLElement, Element>({
    ...options,
    count,
    getScrollElement: () => null,
    scrollToFn: () => {},
    observeElementRect: () => {},
    observeElementOffset: () => {},
    initialRect: { width: 720, height: 600 },
  });
}

describe("transcript measurement cache", () => {
  it("reuses actual virtualizer measurements for unchanged keys and streamed content", () => {
    const update = createTranscriptMeasurements();
    const entries = [message("first"), message("tail")];
    const options = update("session-a", entries);
    const view = virtualizer(options, entries.length);
    view.getVirtualItems();
    view.resizeItem(0, 250);
    const measured = view.getVirtualItems();
    const streamed = update("session-a", [entries[0]!, message("tail", "longer streamed content")]);
    view.setOptions({ ...view.options, ...streamed });
    expect(streamed).toBe(options);
    expect(view.getVirtualItems()).toBe(measured);
    expect(view.getVirtualItems()[0]?.size).toBe(250);
    expect(streamed.estimateSize(1)).toBe(120);
    view.resizeItem(1, 400);
    expect(view.getVirtualItems()[1]?.size).toBe(400);
  });

  it("appends stable keys without hiding reordered or removed entries", () => {
    const update = createTranscriptMeasurements();
    const first = message("first"),
      second = message("second"),
      third = message("third");
    const options = update("session-a", [first, second]);
    const view = virtualizer(options, 2);
    view.getVirtualItems();
    view.resizeItem(0, 250);
    const appended = update("session-a", [first, second, third]);
    expect(appended).toBe(options);
    view.setOptions({ ...view.options, ...appended, count: 3 });
    expect(view.getVirtualItems().map((row) => row.key)).toEqual([
      "session-a:first",
      "session-a:second",
      "session-a:third",
    ]);
    const reordered = update("session-a", [second, first, third]);
    expect(reordered).not.toBe(appended);
    view.setOptions({ ...view.options, ...reordered });
    expect(view.getVirtualItems().map((row) => row.key)).toEqual([
      "session-a:second",
      "session-a:first",
      "session-a:third",
    ]);
    expect(view.getVirtualItems()[1]?.size).toBe(250);
    const removed = update("session-a", [second, first]);
    expect(removed).not.toBe(reordered);
    view.setOptions({ ...view.options, ...removed, count: 2 });
    expect(view.getVirtualItems()).toHaveLength(2);
  });

  it("invalidates equal-length session switches and changed row estimates", () => {
    const update = createTranscriptMeasurements();
    const entries = [message("same-id")];
    const first = update("session-a", entries);
    const view = virtualizer(first, 1);
    view.getVirtualItems();
    view.resizeItem(0, 300);
    const switched = update("session-b", entries);
    view.setOptions({ ...view.options, ...switched });
    expect(view.getVirtualItems()[0]).toMatchObject({ key: "session-b:same-id", size: 120 });
    const tool = update("session-b", [{ ...entries[0]!, kind: "tool" }]);
    expect(tool).not.toBe(switched);
    view.setOptions({ ...view.options, ...tool });
    expect(view.getVirtualItems()[0]?.size).toBe(50);
    expect(first.getItemKey(0)).toBe("session-a:same-id");
  });
});
