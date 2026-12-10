import type { TranscriptEntry } from "../../packages/web/src/state/workbench.js";

export const reviewSessionId = "route-label";
export const revisionPrompt = "Keep the airport code after the destination name.";
const path = "src/route-label.js";
const revisionToolId = "revise-route-label";

function routeLabelFile(expression: string): string {
  return [
    "export function routeLabel(city, code) {",
    '  if (code === "") return city;',
    `  return ${expression};`,
    "}",
    "",
  ].join("\n");
}

const original = routeLabelFile("code");
const proposed = routeLabelFile("city");
const revised = routeLabelFile('city + " (" + code + ")"');

export const routeLabelChange = { path, before: original, after: proposed };

export const reviewEntries: TranscriptEntry[] = [
  { id: "request", kind: "user", text: "Show destination names on the departures board.", ts: 0 },
  {
    id: "proposal",
    kind: "tool",
    toolCallId: "edit-route-label",
    text: `Edit ${path}`,
    detail: { output: routeLabelChange },
    ts: 1,
  },
  {
    id: "preview",
    kind: "message",
    text: "The Oslo departure now reads **Oslo**. It used to read **OSL**.",
    ts: 2,
  },
];

export function hasRevision(entries: TranscriptEntry[]): boolean {
  return entries.some((entry) => entry.toolCallId === revisionToolId);
}

function requestsCode(prompt: string): boolean {
  const request = prompt
    .toLowerCase()
    .trim()
    .replace(/[.!?]+$/, "")
    .replace(/^(?:(?:can|could|would) you )?(?:please )?/, "");
  const subject = /^(?:keep|include|add|show|retain) (.+)$/.exec(request)?.[1];
  if (!subject) return false;
  const label = subject.replace(
    / (?:too|as well|in parentheses|(?:after|next to) the (?:destination(?: name)?|city|name))$/,
    "",
  );
  return (
    /^(?:(?:the|an) )?(?:(?:airport|iata) )?code$/.test(label) ||
    label === "both" ||
    label === "both the name and the code"
  );
}

interface ReviewReply {
  text: string;
  edit?: {
    toolCallId: string;
    name: string;
    output: { path: string; before: string; after: string };
  };
}

export function answerReview(prompt: string, entries: TranscriptEntry[]): ReviewReply {
  if (!requestsCode(prompt)) {
    return {
      text: hasRevision(entries)
        ? "The revised label reads **Oslo (OSL)**. Open the revision on desktop to see the file change."
        : `This sample can revise the label to show both parts. Try “${revisionPrompt}”`,
    };
  }
  if (hasRevision(entries)) return { text: "The label already includes the code: **Oslo (OSL)**." };
  return {
    text: "The departures board now shows **Oslo (OSL)**. The revision keeps the destination name and adds its airport code in parentheses.",
    edit: {
      toolCallId: revisionToolId,
      name: `Revise ${path}`,
      output: { path, before: proposed, after: revised },
    },
  };
}
