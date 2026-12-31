import type {
  AgentEvent,
  HtmlRender,
  MediaItem,
  MessageFinal,
  HelloAckMessage,
  McpApp,
  ProjectState,
  SessionState,
  WorkerReport,
  WorkspaceState,
} from "@echohello/protocol";

export interface TranscriptEntry {
  id: string;
  kind: "user" | "message" | "reasoning" | "tool" | "status" | "error" | "permission";
  text: string;
  ts: number;
  partId?: string;
  render?: HtmlRender;
  media?: MediaItem[];
  streaming?: boolean;
  app?: McpApp;
  toolCallId?: string;
  detail?: unknown;
  delivery?: "sending" | "sent" | "uncertain" | "failed";
}

export interface PendingSend {
  entryId: string;
  draft: string;
  phase: "sending" | "running" | "uncertain";
}

export interface WorkbenchState {
  connection: "connecting" | "connected" | "reconnecting" | "offline";
  hello: HelloAckMessage | null;
  loading: boolean;
  synchronised: boolean;
  error: string | null;
  /** Set when `project.list` fails so the UI can show a retry instead of an empty list. */
  projectError: string | null;
  projects: ProjectState[];
  workspaces: WorkspaceState[];
  sessions: SessionState[];
  reports: WorkerReport[];
  selectedWorkspaceId: string | null;
  selectedSessionId: string | null;
  transcripts: Record<string, TranscriptEntry[]>;
  drafts: Record<string, string>;
  pending: Record<string, PendingSend>;
}

export type WorkbenchAction =
  | { type: "connected"; hello: HelloAckMessage }
  | { type: "disconnected"; reconnecting: boolean }
  | {
      type: "snapshot";
      projects?: ProjectState[];
      workspaces: WorkspaceState[];
      sessions: SessionState[];
    }
  | { type: "project"; project: ProjectState }
  | { type: "projects-loaded"; projects: ProjectState[] }
  | { type: "projects-failed"; message: string | null }
  | { type: "workspace"; workspace: WorkspaceState }
  | { type: "session"; session: SessionState }
  | { type: "report"; report: WorkerReport }
  | { type: "select-workspace"; workspaceId: string | null }
  | { type: "select-session"; sessionId: string }
  | { type: "draft"; sessionId: string; value: string }
  | { type: "send"; sessionId: string; entryId: string; ts: number }
  | { type: "send-failed"; sessionId: string; message: string }
  | { type: "dismiss-uncertain"; sessionId: string }
  | { type: "restore"; replies: MessageFinal[] }
  | { type: "event"; event: AgentEvent }
  | { type: "sync-failed"; message: string }
  | { type: "error"; message: string | null };

export function initialWorkbench(drafts: Record<string, string> = {}): WorkbenchState {
  return {
    connection: "connecting",
    hello: null,
    loading: true,
    synchronised: false,
    error: null,
    projectError: null,
    projects: [],
    workspaces: [],
    sessions: [],
    reports: [],
    selectedWorkspaceId: null,
    selectedSessionId: null,
    transcripts: {},
    drafts,
    pending: {},
  };
}

function upsert<T extends { updatedAt: number }>(
  items: T[],
  item: T,
  key: (value: T) => string,
): T[] {
  const existing = items.find((value) => key(value) === key(item));
  if (existing && existing.updatedAt > item.updatedAt) return items;
  return existing
    ? items.map((value) => (key(value) === key(item) ? item : value))
    : [...items, item];
}

function chooseSession(state: WorkbenchState, workspaceId: string | null): string | null {
  if (!workspaceId) return null;
  const current = state.sessions.find(
    (session) =>
      session.sessionId === state.selectedSessionId && session.workspaceId === workspaceId,
  );
  const activeId = state.workspaces.find(
    (workspace) => workspace.workspaceId === workspaceId,
  )?.activeSessionId;
  return (
    current?.sessionId ??
    state.sessions.find((session) => session.sessionId === activeId)?.sessionId ??
    state.sessions.find((session) => session.workspaceId === workspaceId)?.sessionId ??
    null
  );
}

function selectWorkspace(state: WorkbenchState, workspaceId: string | null): WorkbenchState {
  return {
    ...state,
    selectedWorkspaceId: workspaceId,
    selectedSessionId: chooseSession(state, workspaceId),
  };
}

function updateDelivery(
  state: WorkbenchState,
  sessionId: string,
  delivery: NonNullable<TranscriptEntry["delivery"]>,
): WorkbenchState {
  const pending = state.pending[sessionId];
  if (!pending) return state;
  return {
    ...state,
    transcripts: {
      ...state.transcripts,
      [sessionId]: (state.transcripts[sessionId] ?? []).map((entry) =>
        entry.id === pending.entryId ? { ...entry, delivery } : entry,
      ),
    },
  };
}

function acceptSend(state: WorkbenchState, sessionId: string): WorkbenchState {
  const pending = state.pending[sessionId];
  if (!pending || pending.phase !== "sending") return state;
  const next = updateDelivery(state, sessionId, "sent");
  return {
    ...next,
    drafts: {
      ...next.drafts,
      [sessionId]: next.drafts[sessionId] === pending.draft ? "" : (next.drafts[sessionId] ?? ""),
    },
    pending: { ...next.pending, [sessionId]: { ...pending, phase: "running" } },
  };
}

function finishSend(state: WorkbenchState, sessionId: string, failed: boolean): WorkbenchState {
  const pending = state.pending[sessionId];
  if (!pending) return state;
  const next = failed ? updateDelivery(state, sessionId, "failed") : state;
  const remaining = { ...next.pending };
  delete remaining[sessionId];
  return {
    ...next,
    pending: remaining,
    drafts:
      failed && !(next.drafts[sessionId] ?? "").trim()
        ? { ...next.drafts, [sessionId]: pending.draft }
        : next.drafts,
  };
}

function appendEvent(state: WorkbenchState, event: AgentEvent): WorkbenchState {
  let next = state;
  if (event.type === "message.delta" || event.type === "message.final") {
    next = acceptSend(next, event.sessionId);
  }
  if (event.type === "error") next = finishSend(next, event.sessionId, true);
  const entries = [...(next.transcripts[event.sessionId] ?? [])];
  const id = `${event.type}:${event.ts}:${entries.length}`;
  switch (event.type) {
    case "message.delta":
    case "message.final": {
      const kind = event.type === "message.delta" && event.reasoning ? "reasoning" : "message";
      const streaming = event.type === "message.delta";
      const index = entries.findIndex(
        (entry) => entry.partId === event.partId && entry.kind === kind,
      );
      const visual =
        event.type === "message.final" && event.media
          ? { media: event.media }
          : event.type === "message.final" && event.render
            ? { render: event.render }
            : {};
      if (index < 0) {
        entries.push({
          id,
          kind,
          ...visual,
          ...(event.type === "message.final" && event.app ? { app: event.app } : {}),
          partId: event.partId,
          text: event.text,
          ts: event.ts,
          streaming,
        });
      } else {
        const prior = entries[index];
        if (!prior) break;
        entries[index] = {
          ...prior,
          ...visual,
          ...(event.type === "message.final" && event.app ? { app: event.app } : {}),
          text: streaming ? prior.text + event.text : event.text,
          streaming,
        };
      }
      break;
    }
    case "tool.start":
      entries.push({
        id,
        kind: "tool",
        toolCallId: event.toolCallId,
        text: event.name,
        detail: { input: event.input },
        ts: event.ts,
      });
      break;
    case "tool.progress":
    case "tool.result": {
      const index = entries.findIndex((entry) => entry.toolCallId === event.toolCallId);
      const prior = index < 0 ? undefined : entries[index];
      const entry: TranscriptEntry = {
        id: prior?.id ?? id,
        kind: "tool",
        toolCallId: event.toolCallId,
        text: prior?.text ?? event.toolCallId,
        detail:
          event.type === "tool.result"
            ? {
                input: (prior?.detail as { input?: unknown } | undefined)?.input,
                output: event.output,
                durationMs: event.durationMs,
              }
            : {
                input: (prior?.detail as { input?: unknown } | undefined)?.input,
                progress: event.progress,
              },
        ts: event.ts,
      };
      if (index < 0) entries.push(entry);
      else entries[index] = entry;
      break;
    }
    case "permission_request":
      entries.push({
        id: event.requestId,
        kind: "permission",
        text: event.reason,
        detail: event.payload,
        ts: event.ts,
      });
      break;
    case "error":
      entries.push({
        id,
        kind: "error",
        text: event.message,
        detail: { code: event.code },
        ts: event.ts,
      });
      break;
    case "status": {
      const session = next.sessions.find((value) => value.sessionId === event.sessionId);
      return session
        ? reduceWorkbench(next, {
            type: "session",
            session: { ...session, status: event.status, updatedAt: event.ts },
          })
        : next;
    }
    default: {
      const unexpected: never = event;
      return unexpected;
    }
  }
  return { ...next, transcripts: { ...next.transcripts, [event.sessionId]: entries } };
}

export function canSend(
  state: WorkbenchState,
  sessionId: string | null = state.selectedSessionId,
): boolean {
  const session = state.sessions.find((value) => value.sessionId === sessionId);
  return (
    state.connection === "connected" &&
    state.synchronised &&
    !state.loading &&
    !!session &&
    !["running", "waiting", "paused"].includes(session.status) &&
    !(sessionId && state.pending[sessionId]) &&
    !Object.values(state.pending).some((pending) => pending.phase === "sending") &&
    !!(sessionId && state.drafts[sessionId]?.trim())
  );
}

export function reduceWorkbench(state: WorkbenchState, action: WorkbenchAction): WorkbenchState {
  switch (action.type) {
    case "connected": {
      const sameServer = !state.hello || state.hello.serverId === action.hello.serverId;
      return {
        ...state,
        connection: "connected",
        hello: action.hello,
        loading: true,
        synchronised: false,
        error: null,
        projectError: null,
        ...(sameServer
          ? {}
          : {
              projects: [],
              workspaces: [],
              sessions: [],
              reports: [],
              transcripts: {},
              selectedWorkspaceId: null,
              selectedSessionId: null,
            }),
      };
    }
    case "disconnected": {
      let next: WorkbenchState = {
        ...state,
        connection: action.reconnecting ? ("reconnecting" as const) : ("offline" as const),
        loading: false,
        synchronised: false,
      };
      for (const [sessionId, pending] of Object.entries(state.pending)) {
        next = {
          ...updateDelivery(next, sessionId, "uncertain"),
          pending: { ...next.pending, [sessionId]: { ...pending, phase: "uncertain" } },
          drafts: !(next.drafts[sessionId] ?? "").trim()
            ? { ...next.drafts, [sessionId]: pending.draft }
            : next.drafts,
        };
      }
      return next;
    }
    case "snapshot": {
      const projects = (action.projects ?? state.projects).map(
        (project) =>
          state.projects.find(
            (value) => value.projectId === project.projectId && value.updatedAt > project.updatedAt,
          ) ?? project,
      );
      const workspaces = action.workspaces.map(
        (workspace) =>
          state.workspaces.find(
            (value) =>
              value.workspaceId === workspace.workspaceId && value.updatedAt > workspace.updatedAt,
          ) ?? workspace,
      );
      const sessions = action.sessions.map(
        (session) =>
          state.sessions.find(
            (value) => value.sessionId === session.sessionId && value.updatedAt > session.updatedAt,
          ) ?? session,
      );
      const next = {
        ...state,
        projects,
        workspaces,
        sessions,
        loading: false,
        synchronised: true,
        // An authoritative project list means the last `project.list` attempt succeeded.
        projectError: action.projects ? null : state.projectError,
      };
      return selectWorkspace(
        next,
        workspaces.some((workspace) => workspace.workspaceId === state.selectedWorkspaceId)
          ? state.selectedWorkspaceId
          : (workspaces[0]?.workspaceId ?? null),
      );
    }
    case "project": {
      return {
        ...state,
        projects: upsert(state.projects, action.project, (project) => project.projectId),
      };
    }
    case "projects-loaded": {
      const projects = action.projects.map(
        (project) =>
          state.projects.find(
            (value) => value.projectId === project.projectId && value.updatedAt > project.updatedAt,
          ) ?? project,
      );
      return { ...state, projects, projectError: null };
    }
    case "projects-failed":
      return { ...state, projectError: action.message };
    case "report": {
      const exists = state.reports.some((item) => item.reportId === action.report.reportId);
      const reports = exists ? state.reports : [action.report, ...state.reports].slice(0, 100);
      const sessions = state.sessions.map((session) => {
        if (session.sessionId !== action.report.sessionId) return session;
        // A late worker_report must never replace a newer checkpoint already on the session.
        const latest = session.latestReport;
        const latestReport =
          latest && latest.createdAt > action.report.createdAt ? latest : action.report;
        return {
          ...session,
          latestReport,
          updatedAt: Math.max(session.updatedAt, action.report.createdAt),
        };
      });
      return { ...state, reports, sessions };
    }
    case "workspace": {
      const next = {
        ...state,
        workspaces: upsert(
          state.workspaces,
          action.workspace,
          (workspace) => workspace.workspaceId,
        ),
      };
      return state.selectedWorkspaceId ? next : selectWorkspace(next, action.workspace.workspaceId);
    }
    case "session": {
      if (
        state.sessions.some(
          (session) =>
            session.sessionId === action.session.sessionId &&
            session.updatedAt > action.session.updatedAt,
        )
      ) {
        return state;
      }
      let next = {
        ...state,
        sessions: upsert(state.sessions, action.session, (session) => session.sessionId),
      };
      if (action.session.status === "running") next = acceptSend(next, action.session.sessionId);
      if (action.session.status === "error") {
        next = finishSend(next, action.session.sessionId, true);
      } else if (
        ["idle", "done"].includes(action.session.status) &&
        next.pending[action.session.sessionId]?.phase === "running"
      ) {
        next = finishSend(next, action.session.sessionId, false);
      }
      const sessionId = action.session.sessionId;
      const transcript = next.transcripts[sessionId];
      if (
        ["idle", "done", "error"].includes(action.session.status) &&
        transcript?.some((entry) => entry.streaming)
      ) {
        next = {
          ...next,
          transcripts: {
            ...next.transcripts,
            [sessionId]: transcript.map((entry) =>
              entry.streaming ? { ...entry, streaming: false } : entry,
            ),
          },
        };
      }
      if (!next.selectedSessionId && action.session.workspaceId === next.selectedWorkspaceId) {
        next = { ...next, selectedSessionId: action.session.sessionId };
      }
      return next;
    }
    case "select-workspace":
      return selectWorkspace(state, action.workspaceId);
    case "select-session": {
      const session = state.sessions.find((value) => value.sessionId === action.sessionId);
      return session
        ? {
            ...state,
            selectedWorkspaceId: session.workspaceId,
            selectedSessionId: session.sessionId,
          }
        : state;
    }
    case "draft":
      return { ...state, drafts: { ...state.drafts, [action.sessionId]: action.value } };
    case "send": {
      if (!canSend(state, action.sessionId)) return state;
      const draft = state.drafts[action.sessionId];
      if (draft === undefined) return state;
      return {
        ...state,
        error: null,
        pending: {
          ...state.pending,
          [action.sessionId]: { entryId: action.entryId, draft, phase: "sending" },
        },
        transcripts: {
          ...state.transcripts,
          [action.sessionId]: [
            ...(state.transcripts[action.sessionId] ?? []),
            {
              id: action.entryId,
              kind: "user",
              text: draft.trim(),
              ts: action.ts,
              delivery: "sending",
            },
          ],
        },
      };
    }
    case "send-failed":
      return { ...finishSend(state, action.sessionId, true), error: action.message };
    case "dismiss-uncertain": {
      const pending = { ...state.pending };
      if (pending[action.sessionId]?.phase === "uncertain") delete pending[action.sessionId];
      return { ...state, pending };
    }
    case "restore": {
      const transcripts = { ...state.transcripts };
      for (const event of action.replies) {
        const entries = [...(transcripts[event.sessionId] ?? [])];
        if (entries.some((e) => e.partId === event.partId)) continue;
        const index = entries.findIndex((e) => e.ts > event.ts);
        entries.splice(index < 0 ? entries.length : index, 0, {
          ...(event.app ? { app: event.app } : {}),
          id: "saved:" + event.partId,
          partId: event.partId,
          kind: "message",
          text: event.text,
          ts: event.ts,
          ...(event.render ? { render: event.render } : {}),
          ...(event.media ? { media: event.media } : {}),
        });
        transcripts[event.sessionId] = entries;
      }
      return { ...state, transcripts };
    }
    case "event":
      return appendEvent(state, action.event);
    case "error":
      return { ...state, error: action.message };
    case "sync-failed":
      return { ...state, error: action.message, loading: false, synchronised: false };
    default: {
      const unexpected: never = action;
      return unexpected;
    }
  }
}

export function workspaceLabel(workspace: WorkspaceState): string {
  return workspace.repoName ?? workspace.cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? workspace.cwd;
}
