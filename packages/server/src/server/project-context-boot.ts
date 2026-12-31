import {
  CONTEXT_LIMITS,
  contextByteLength,
  type ContextBootPinnedEntry,
  type ContextBootPreamble,
  type ContextEntryMeta,
} from "@echohello/protocol";

const CATALOG_SUMMARY_MAX_CHARS = 120;
const TRUNCATION_MARKER = "…";
const PINNED_HEADING = "### Pinned entries\n";

export interface BuildContextBootPreambleArgs {
  readonly projectId: string;
  readonly projectRevision: number;
  /** Metadata-only index entries. Bodies are loaded lazily, pinned entries only. */
  readonly entries: readonly ContextEntryMeta[];
  readonly loadBody: (entryId: string) => Promise<string | null>;
}

/** Pinned first, then most recently updated, with a stable id tie-break. */
export function compareContextEntries(a: ContextEntryMeta, b: ContextEntryMeta): number {
  if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
  if (a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt;
  return a.entryId < b.entryId ? -1 : a.entryId > b.entryId ? 1 : 0;
}

function truncateUtf8(value: string, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  if (contextByteLength(value) <= maxBytes) return value;
  const bytes = new TextEncoder().encode(value).slice(0, maxBytes);
  let text = new TextDecoder("utf-8").decode(bytes);
  while (text.endsWith("\uFFFD")) text = text.slice(0, -1);
  return text;
}

function clampChars(value: string, maxChars: number): string {
  const chars = [...value];
  if (chars.length <= maxChars) return value;
  return `${chars.slice(0, maxChars).join("")}${TRUNCATION_MARKER}`;
}

function catalogLine(meta: ContextEntryMeta): string {
  const summary = clampChars(meta.summary, CATALOG_SUMMARY_MAX_CHARS);
  const tags = meta.tags.length > 0 ? ` {${meta.tags.join(", ")}}` : "";
  const pin = meta.pinned ? " 📌" : "";
  const suffix = summary.length > 0 ? ` — ${summary}` : "";
  return `- ${meta.entryId} [${meta.kind}] ${clampChars(meta.title, CONTEXT_LIMITS.titleMaxChars)} (v${meta.version})${pin}${tags}${suffix}`;
}

function pinnedBlock(entry: ContextBootPinnedEntry): string {
  return `#### ${entry.title} (${entry.entryId} v${entry.version})\n${entry.body}`;
}

function render(
  projectId: string,
  projectRevision: number,
  entryCount: number,
  catalog: readonly string[],
  pinned: readonly ContextBootPinnedEntry[],
): string {
  const header = [
    `## Shared project context (${projectId}, rev ${projectRevision}, ${entryCount} entries)`,
    "",
    "Durable decisions, research, conventions and artifacts for this project.",
    "Read one entry with `context.read`, find more with `context.search`,",
    "publish new knowledge with `context.create` / `context.update`.",
    "",
  ].join("\n");
  const catalogSection =
    catalog.length > 0
      ? ["### Catalog", ...catalog, ""].join("\n")
      : ["### Catalog", "- (no shared context entries yet)", ""].join("\n");
  const pinnedSection =
    pinned.length > 0 ? ["### Pinned entries", ...pinned.map(pinnedBlock), ""].join("\n") : "";
  return `${header}${catalogSection}${pinnedSection}`.trimEnd();
}

/**
 * Builds the bounded boot preamble injected into worker and reviewer sessions.
 *
 * Reads index metadata plus pinned bodies only, never coordinator transcripts.
 * The catalog is capped at 32 entries and 4 KiB, pinned bodies at 12 KiB, and
 * the whole preamble is hard-capped at 16 KiB by dropping entries, never by
 * exceeding the ceiling.
 */
export async function buildContextBootPreamble(
  args: BuildContextBootPreambleArgs,
): Promise<ContextBootPreamble> {
  const sorted = [...args.entries].sort(compareContextEntries).slice(0, CONTEXT_LIMITS.maxEntries);
  const entryCount = Math.min(args.entries.length, CONTEXT_LIMITS.maxEntries);

  const catalogLines: string[] = [];
  const catalog: ContextEntryMeta[] = [];
  let catalogBytes = 0;
  let truncated = false;

  for (const meta of sorted) {
    if (catalogLines.length >= CONTEXT_LIMITS.bootCatalogMaxEntries) {
      truncated = true;
      break;
    }
    const line = catalogLine(meta);
    const lineBytes = contextByteLength(line) + 1;
    if (catalogBytes + lineBytes > CONTEXT_LIMITS.bootCatalogMaxBytes) {
      truncated = true;
      break;
    }
    catalogLines.push(line);
    catalog.push(meta);
    catalogBytes += lineBytes;
  }

  const pinnedCandidates = sorted.filter((meta) => meta.pinned);
  const pinned: ContextBootPinnedEntry[] = [];
  const fixedOverhead =
    contextByteLength(render(args.projectId, args.projectRevision, entryCount, catalogLines, [])) +
    contextByteLength(PINNED_HEADING);
  const pinnedBudget = Math.max(
    0,
    Math.min(
      CONTEXT_LIMITS.bootPinnedBodyMaxBytes,
      CONTEXT_LIMITS.bootPreambleMaxBytes - fixedOverhead,
    ),
  );
  let pinnedBytes = 0;

  for (const meta of pinnedCandidates) {
    const emptyBlockBytes =
      contextByteLength(
        pinnedBlock({ entryId: meta.entryId, title: meta.title, version: meta.version, body: "" }),
      ) + 1;
    if (pinnedBytes + emptyBlockBytes > pinnedBudget) {
      truncated = true;
      continue;
    }
    const loaded = await args.loadBody(meta.entryId);
    if (loaded === null) continue;
    const blockBytes =
      contextByteLength(
        pinnedBlock({
          entryId: meta.entryId,
          title: meta.title,
          version: meta.version,
          body: loaded,
        }),
      ) + 1;
    if (pinnedBytes + blockBytes > pinnedBudget) {
      truncated = true;
      continue;
    }
    pinned.push({ entryId: meta.entryId, title: meta.title, version: meta.version, body: loaded });
    pinnedBytes += blockBytes;
  }

  let preamble = render(args.projectId, args.projectRevision, entryCount, catalogLines, pinned);

  // Hard ceiling: drop pinned entries, then catalog lines, until we fit.
  while (contextByteLength(preamble) > CONTEXT_LIMITS.bootPreambleMaxBytes) {
    truncated = true;
    if (pinned.length > 0) {
      pinned.pop();
    } else if (catalogLines.length > 0) {
      catalogLines.pop();
      catalog.pop();
    } else {
      preamble = truncateUtf8(preamble, CONTEXT_LIMITS.bootPreambleMaxBytes);
      break;
    }
    preamble = render(args.projectId, args.projectRevision, entryCount, catalogLines, pinned);
  }

  return {
    projectId: args.projectId,
    projectRevision: args.projectRevision,
    entryCount: entryCount,
    catalog,
    pinned,
    preamble,
    bytes: contextByteLength(preamble),
    truncated,
  };
}
