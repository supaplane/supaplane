import type { TranscriptEntry } from "../state/workbench.js";

interface Measurements {
  getItemKey: (index: number) => string;
  estimateSize: (index: number) => number;
}

interface MeasurementScope {
  sessionId: string;
  entries: readonly TranscriptEntry[];
  keys: string[];
  options: Measurements;
}

export function createTranscriptMeasurements() {
  let previous: MeasurementScope | undefined;

  return (sessionId: string, entries: readonly TranscriptEntry[]): Measurements => {
    const compatible =
      previous?.sessionId === sessionId &&
      entries.length >= previous.entries.length &&
      (previous.entries === entries ||
        previous.entries.every(
          (entry, index) => entries[index]?.id === entry.id && entries[index]?.kind === entry.kind,
        ));

    if (previous && compatible) {
      for (let index = previous.keys.length; index < entries.length; index++) {
        const entry = entries[index];
        if (!entry) continue;
        previous.keys.push(`${sessionId}:${entry.id}`);
      }
      previous.entries = entries;
      return previous.options;
    }

    const keys = entries.map((entry) => `${sessionId}:${entry.id}`);
    const scope: MeasurementScope = {
      sessionId,
      entries,
      keys,
      options: {
        getItemKey: (index) => keys[index] ?? `${sessionId}:${index}`,
        estimateSize: (index) => (scope.entries[index]?.kind === "tool" ? 50 : 120),
      },
    };
    previous = scope;
    return scope.options;
  };
}
