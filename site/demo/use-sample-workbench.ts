import { useSyncExternalStore } from "react";
import {
  type TranscriptEntry,
  type WorkbenchAction,
  type WorkbenchState,
  canSend,
  initialWorkbench,
  reduceWorkbench,
} from "../../packages/web/src/state/workbench.js";

import type { useWorkbench as useDaemonWorkbench } from "../../packages/web/src/state/use-workbench.js";
import { answerReview, reviewEntries, reviewSessionId } from "./route-label-review.js";

type Session = WorkbenchState["sessions"][number];
const providerId = "sample-agent";
const endpoint = "demo://workspaces";
const routes = [
  { from: "LIS", to: "HND", destination: "Tokyo Haneda" },
  { from: "LIS", to: "OSL", destination: "Oslo" },
];
const routeTable = [
  "| From | To | Destination |",
  "| --- | --- | --- |",
  ...routes.map((route) => `| ${route.from} | ${route.to} | ${route.destination} |`),
].join("\n");

function answerRouteQuestion(prompt: string): string {
  const query = prompt.toLowerCase();
  if (/which file|what file|file name|filename|where did you (find|read)/.test(query)) {
    return "I read `routes.json` in the sample project. It lists the origin, airport code and destination for each route.";
  }
  const matches = routes.filter(
    (route) =>
      query.includes(route.to.toLowerCase()) ||
      route.destination
        .toLowerCase()
        .split(" ")
        .some((word) => query.includes(word)),
  );
  if (matches.length) {
    return matches
      .map(
        (route) =>
          `${route.destination} is **${route.to}**. Its flight leaves Lisbon (**${route.from}**).`,
      )
      .join("\n\n");
  }
  if (/route|lisbon|\blis\b|destination|airport|code|flight|file/.test(query)) {
    return `Both routes depart Lisbon.\n\n${routeTable}`;
  }
  return "This sample agent can look up the routes in `routes.json`. Try “Which flight goes to Oslo?” or “List the airport codes.”";
}

const routeSample = { file: "routes.json", output: routes, reply: answerRouteQuestion };
const interviewSample = {
  file: "interviews.md",
  output:
    "Ari: I kept reopening old sessions to find yesterday’s notes.\nBea: I found the workspace quickly, but I couldn’t remember which session had my notes.",
  reply(prompt: string): string {
    if (/file|source|read/i.test(prompt)) {
      return "I read `interviews.md` in Studio notes. It contains two interviews about finding earlier work.";
    }
    if (/who|ari|bea|quote/i.test(prompt)) {
      return "Ari reopened old sessions one by one. Bea remembered the workspace but couldn’t identify the session. Both were looking for earlier notes.";
    }
    if (/summar|find|notes|interview|pattern|common|suggest|twice/i.test(prompt)) {
      return "Both people struggled to find earlier notes. A short session preview could help them recognise the right conversation before opening it.";
    }
    return "This sample agent can summarise the two interviews in `interviews.md`. Try “What did they have in common?” or “Who mentioned notes?”";
  },
};

function makeSession(workspaceId: string, sessionId: string, title: string): Session {
  return {
    workspaceId,
    sessionId,
    title,
    providerId,
    status: "idle",
    startedAt: 0,
    updatedAt: 0,
    forkCount: 0,
  };
}

function sampleEntries(
  question: string,
  sample: typeof routeSample | typeof interviewSample = routeSample,
): TranscriptEntry[] {
  return [
    { id: "question", kind: "user", text: question, ts: 0 },
    {
      id: "read",
      kind: "tool",
      text: `Read ${sample.file}`,
      detail: { file: sample.file, output: sample.output },
      ts: 1,
    },
    { id: "answer", kind: "message", text: sample.reply(question), ts: 2 },
  ];
}

function initialSample(): WorkbenchState {
  return {
    ...initialWorkbench(),
    hello: {
      type: "hello_ack",
      protocolVersion: 1,
      serverVersion: "sample",
      serverId: "Supaplane demo",
      capabilities: {
        providers: [providerId],
        relay: false,
        worktrees: true,
        scheduling: false,
        voice: false,
        settingsSync: false,
      },
      daemon: { startedAt: 0, platform: "browser", arch: "sample" },
    },
    connection: "connected",
    synchronised: true,
    loading: false,
    workspaces: [
      {
        workspaceId: "atlas",
        cwd: "/sample/atlas",
        repoName: "Atlas",
        branch: "main",
        dirty: false,
        freshness: "active",
        updatedAt: 0,
      },
      {
        workspaceId: "studio",
        cwd: "/sample/studio-notes",
        repoName: "Studio notes",
        branch: "main",
        dirty: false,
        freshness: "active",
        updatedAt: 0,
      },
    ],
    sessions: [
      makeSession("atlas", reviewSessionId, "Review route labels"),
      makeSession("atlas", "routes", "Inspect the route list"),
      makeSession("atlas", "codes", "Check airport codes"),
      makeSession("studio", "interviews", "Summarise the interviews"),
    ],
    selectedWorkspaceId: "atlas",
    selectedSessionId: reviewSessionId,
    transcripts: {
      [reviewSessionId]: reviewEntries,
      interviews: sampleEntries("What did the two interviews have in common?", interviewSample),
      routes: sampleEntries("Which routes leave Lisbon in the sample file?"),
      codes: sampleEntries("What is the airport code for Tokyo Haneda?"),
    },
  };
}

// The embedded desktop and the inline phone subscribe to the same page-local store.
let sample = initialSample();
const listeners = new Set<() => void>();
const getSample = (): WorkbenchState => sample;
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return (): void => {
    listeners.delete(listener);
  };
}

function publish(next: WorkbenchState): void {
  if (next === sample) return;
  sample = next;
  for (const listener of listeners) listener();
}

function dispatch(action: WorkbenchAction): void {
  publish(reduceWorkbench(sample, action));
}

export function useSampleState(): WorkbenchState {
  return useSyncExternalStore(subscribe, getSample);
}

type SampleLine = Pick<TranscriptEntry, "kind" | "text" | "detail" | "toolCallId">;

export function appendSampleLines(sessionId: string, lines: SampleLine[]): void {
  const prior = sample.transcripts[sessionId] ?? [];
  const ts = Date.now();
  const added = lines.map((line) => ({ ...line, id: crypto.randomUUID(), ts }));
  publish({ ...sample, transcripts: { ...sample.transcripts, [sessionId]: [...prior, ...added] } });
}

export function showSampleSession(sessionId: string): void {
  const session = sample.sessions.find((item) => item.sessionId === sessionId);
  if (!session) return;
  if (sample.selectedWorkspaceId !== session.workspaceId) {
    dispatch({ type: "select-workspace", workspaceId: session.workspaceId });
  }
  dispatch({ type: "select-session", sessionId });
}

export function importSampleSession(item: {
  id: string;
  source: string;
  title: string;
  question: string;
  reply: string;
}): void {
  if (!sample.sessions.some((session) => session.sessionId === item.id)) {
    const session = { ...makeSession("atlas", item.id, item.title), providerId: item.source };
    publish({
      ...sample,
      sessions: [...sample.sessions, session],
      transcripts: {
        ...sample.transcripts,
        [item.id]: [
          { id: "question", kind: "user", text: item.question, ts: 0 },
          { id: "answer", kind: "message", text: item.reply, ts: 1 },
        ],
      },
    });
  }
  showSampleSession(item.id);
}

export function inspectSampleHost(name: string, address: string): void {
  const sessionId = "host-inspection";
  dispatch({ type: "session", session: makeSession("atlas", sessionId, "Inspect workspace host") });
  showSampleSession(sessionId);
  appendSampleLines(sessionId, [
    { kind: "user", text: `Inspect the Atlas worktree on ${name}.` },
    {
      kind: "tool",
      text: "Read host status",
      detail: { host: address, workspace: "Atlas", branch: "main" },
    },
    {
      kind: "message",
      text: `Connected to **${name}** in the sample.

\`\`\`console
$ git branch --show-current
main
$ git status --short
 M src/route-label.js
\`\`\``,
    },
  ]);
}

export function handOff(sessionId: string, harness: string): void {
  const session = sample.sessions.find((item) => item.sessionId === sessionId);
  if (!session || session.providerId === harness) return;
  dispatch({
    type: "session",
    session: { ...session, providerId: harness, updatedAt: Date.now() },
  });
  appendSampleLines(sessionId, [
    {
      kind: "message",
      text: `**${harness}** picked up this conversation with its existing transcript and draft.`,
    },
  ]);
}

const runDelay = 1400;
const runStagger = 700;
const assignments = [
  {
    role: "Implementation",
    result: "Updated the sample board to display Oslo (OSL) and Tokyo (HND).",
  },
  {
    role: "Tests",
    result: "Checked the empty code case and both destination labels. All three sample cases pass.",
  },
] as const;
const assignedResults = new Map<string, string>();

export function runAssignments(task: string, harnesses: string[], parentId?: string): string[] {
  const parent = sample.sessions.find((item) => item.sessionId === parentId);
  const workspaceId = parent?.workspaceId ?? sample.selectedWorkspaceId ?? "atlas";
  const ids = harnesses.map((harness, index) => {
    const job = assignments[index % assignments.length] ?? assignments[0];
    const sessionId = crypto.randomUUID();
    const session = makeSession(workspaceId, sessionId, `${job.role} · ${task}`);
    dispatch({
      type: "session",
      session: {
        ...session,
        providerId: harness,
        status: "running",
        parentSessionId: parentId ?? null,
      },
    });
    appendSampleLines(sessionId, [
      { kind: "user", text: task },
      {
        kind: "message",
        text: `${harness} is working on the ${job.role.toLowerCase()} pass in this sample.`,
      },
    ]);
    assignedResults.set(sessionId, job.result);
    setTimeout(
      () => {
        const current = sample.sessions.find((item) => item.sessionId === sessionId);
        if (!current) return;
        appendSampleLines(sessionId, [{ kind: "message", text: job.result }]);
        dispatch({
          type: "session",
          session: { ...current, status: "idle", updatedAt: Date.now() },
        });
        if (parentId) {
          appendSampleLines(parentId, [
            {
              kind: "message",
              text: `**${job.role} subagent returned** · ${harness}\n\n${job.result}`,
            },
          ]);
        }
      },
      runDelay + index * runStagger,
    );
    return sessionId;
  });
  if (parent) {
    dispatch({ type: "session", session: { ...parent, forkCount: parent.forkCount + ids.length } });
    appendSampleLines(parent.sessionId, [
      { kind: "user", text: task },
      {
        kind: "message",
        text: `Delegated implementation and tests to ${harnesses.join(" and ")}. Results return to this parent chat.`,
      },
    ]);
  } else if (ids[0]) showSampleSession(ids[0]);
  return ids;
}

// A phone submission has its own draft. Preserve any unsent desktop draft for that session.
export function sendSampleMessage(sessionId: string, phonePrompt?: string): boolean {
  const desktopDraft = sample.drafts[sessionId] ?? "";
  const prompt = phonePrompt ?? desktopDraft;
  const session = sample.sessions.find((item) => item.sessionId === sessionId);
  let next = reduceWorkbench(sample, { type: "draft", sessionId, value: prompt });
  if (!session || !canSend(next, sessionId)) return false;
  const ts = Date.now();
  const id = crypto.randomUUID();
  next = reduceWorkbench(next, { type: "send", sessionId, entryId: id, ts });
  next = reduceWorkbench(next, {
    type: "session",
    session: { ...session, status: "running", updatedAt: ts },
  });
  const review =
    sessionId === reviewSessionId
      ? answerReview(prompt, next.transcripts[sessionId] ?? [])
      : undefined;
  if (review?.edit) {
    const { toolCallId, name, output } = review.edit;
    next = reduceWorkbench(next, {
      type: "event",
      event: { type: "tool.start", sessionId, toolCallId, name, input: { path: output.path }, ts },
    });
    next = reduceWorkbench(next, {
      type: "event",
      event: { type: "tool.result", sessionId, toolCallId, output, durationMs: 0, ts },
    });
  }
  const responder = session.workspaceId === "studio" ? interviewSample : routeSample;
  next = reduceWorkbench(next, {
    type: "event",
    event: {
      type: "message.final",
      sessionId,
      partId: id,
      text: review?.text ?? assignedResults.get(sessionId) ?? responder.reply(prompt),
      ts,
    },
  });
  next = reduceWorkbench(next, {
    type: "session",
    session: { ...session, status: "idle", updatedAt: ts },
  });
  if (phonePrompt !== undefined) {
    next = reduceWorkbench(next, { type: "draft", sessionId, value: desktopDraft });
  }
  publish(next);
  return true;
}

export function useWorkbench(): ReturnType<typeof useDaemonWorkbench> {
  const state = useSampleState();

  function send(): void {
    if (state.selectedSessionId) sendSampleMessage(state.selectedSessionId);
  }

  function openWorkspace(directory: string): void {
    const cwd = directory.trim();
    if (!cwd) return;
    const previous = state.workspaces.find((item) => item.cwd === cwd);
    if (previous) {
      dispatch({ type: "select-workspace", workspaceId: previous.workspaceId });
      return;
    }
    const workspaceId = crypto.randomUUID();
    dispatch({
      type: "workspace",
      workspace: { workspaceId, cwd, freshness: "active", dirty: false, updatedAt: Date.now() },
    });
    dispatch({ type: "select-workspace", workspaceId });
  }

  function startSession(workspaceId: string): void {
    const sessionId = crypto.randomUUID();
    dispatch({
      type: "session",
      session: makeSession(workspaceId, sessionId, "New sample session"),
    });
    dispatch({ type: "select-session", sessionId });
  }

  function reconnect(nextEndpoint?: string): void {
    dispatch({
      type: "error",
      message:
        nextEndpoint && nextEndpoint !== endpoint
          ? "This demo uses sample workspaces. Run Supaplane from source to connect to your daemon."
          : null,
    });
  }

  return {
    state,
    dispatch,
    send,
    openWorkspace,
    startSession,
    reconnect,
    connection: { endpoint, clientType: "web" },
    operation: null,
    stoppingSessionId: null,
    // Sample replies complete synchronously, so the renderer never offers a stop action.
    stop: (): undefined => undefined,
  };
}
