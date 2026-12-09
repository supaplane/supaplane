import { create } from "zustand";
import { SupaplaneClient } from "@echohello/client";
import {
  SessionStateSchema,
  WorkspaceStateSchema,
  type AgentEvent,
  type HelloAckMessage,
  type SessionState,
  type WorkspaceState,
} from "@echohello/protocol";

import { permissionEventFromSession, upsertPermissionEvent } from "../permission-prompt.js";
import {
  clearConnection,
  clearTrustedServer,
  loadSavedConnection,
  loadTrustedServer,
  saveConnection,
  saveTrustedServer,
  type SavedConnection,
} from "../storage.js";

export type ConnectionStatus =
  | "idle"
  | "connecting"
  | "connected"
  | "disconnected"
  | "error"
  | "reconnecting"
  | "exhausted";

interface ConnectionState {
  status: ConnectionStatus;
  error: string | null;
  serverId: string | null;
  serverLabel: string | null;
  serverVersion: string | null;
  fingerprint: string | null;
  trusted: boolean;
  client: SupaplaneClient | null;
  endpoint: string | null;
  reconnectAttempt: number;

  workspaces: Map<string, WorkspaceState>;
  sessions: Map<string, SessionState>;
  selectedSessions: Map<string, string>;
  events: Map<string, AgentEvent[]>;

  saved: SavedConnection | null;
  hydrated: boolean;

  hydrate: () => Promise<void>;
  connect: (input: { endpoint: string; label?: string }) => Promise<void>;
  disconnect: () => void;
  forget: () => Promise<void>;
  selectSession: (workspaceId: string, sessionId: string) => void;
  recordEvent: (event: AgentEvent) => void;
  clearEvents: (sessionId: string) => void;
}

const makeClientId = (): string =>
  `mobile-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;

let connectAttempt = 0;
let storageTail: Promise<void> = Promise.resolve();

type ConnectionUpdate =
  | Partial<ConnectionState>
  | ((state: ConnectionState) => Partial<ConnectionState>);

function enqueueStorage(task: () => Promise<void>): Promise<void> {
  const run = storageTail.then(task, task);
  storageTail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function attemptIsCurrent(attempt: number): boolean {
  return attempt === connectAttempt;
}

function withPendingPermission(
  events: Map<string, AgentEvent[]>,
  session: SessionState,
): Map<string, AgentEvent[]> {
  const pending = permissionEventFromSession(session);
  if (pending === null) return events;
  const next = new Map(events);
  const list = events.get(session.sessionId) ?? [];
  next.set(session.sessionId, upsertPermissionEvent(list, pending));
  return next;
}

function readList(result: unknown, key: "workspaces" | "sessions"): unknown {
  return typeof result === "object" && result !== null ? Reflect.get(result, key) : undefined;
}

async function restoreSnapshot(
  client: SupaplaneClient,
  isCurrent: () => boolean,
  apply: (update: ConnectionUpdate) => void,
): Promise<void> {
  try {
    const [workspaceResult, sessionResult] = await Promise.all([
      client.rpc("workspace.list"),
      client.rpc("session.list"),
    ]);
    if (!isCurrent()) return;
    const workspaces = WorkspaceStateSchema.array().parse(readList(workspaceResult, "workspaces"));
    const sessions = SessionStateSchema.array().parse(readList(sessionResult, "sessions"));

    apply((state) => {
      let events = state.events;
      for (const session of sessions) {
        events = withPendingPermission(events, session);
      }
      return {
        workspaces: new Map(workspaces.map((workspace) => [workspace.workspaceId, workspace])),
        sessions: new Map(sessions.map((session) => [session.sessionId, session])),
        events,
      };
    });
  } catch (err) {
    if (!isCurrent()) return;
    const message = err instanceof Error ? err.message : String(err);
    apply({ error: `Failed to restore session state: ${message}` });
  }
}

function bindMobileClient(
  client: SupaplaneClient,
  attempt: number,
  apply: (update: ConnectionUpdate) => void,
  recordEvent: (event: AgentEvent) => void,
): void {
  client.on("error", (err) => {
    if (!attemptIsCurrent(attempt)) return;
    apply({ status: "error", error: err.message });
  });
  client.on("reconnecting", ({ attempt: reconnectAttempt }) => {
    if (!attemptIsCurrent(attempt)) return;
    apply({ status: "reconnecting", reconnectAttempt });
  });
  client.on("exhausted", () => {
    if (!attemptIsCurrent(attempt)) return;
    apply({ status: "exhausted", error: "Reconnect attempts exhausted" });
  });
  client.onAgentEvent((event) => {
    if (attemptIsCurrent(attempt)) recordEvent(event);
  });
  client.onWorkspaceState((workspace) => {
    if (!attemptIsCurrent(attempt)) return;
    apply((state) => {
      const next = new Map(state.workspaces);
      next.set(workspace.workspaceId, workspace);
      return { workspaces: next };
    });
  });
  client.onSessionState((session) => {
    if (!attemptIsCurrent(attempt)) return;
    apply((state) => {
      const next = new Map(state.sessions);
      next.set(session.sessionId, session);
      return { sessions: next, events: withPendingPermission(state.events, session) };
    });
  });
}

interface AcceptedConnection {
  isCurrent: () => boolean;
  ack: HelloAckMessage;
  endpoint: string;
  label: string | undefined;
  apply: (update: Partial<ConnectionState>) => void;
}

async function publishAcceptedConnection(input: AcceptedConnection): Promise<void> {
  const { isCurrent, ack, endpoint, label, apply } = input;
  if (!isCurrent()) return;
  const fingerprint = ack.pairing?.serverPublicKeyFingerprint ?? null;
  const daemonTrusted = ack.pairing?.trusted ?? false;
  const savedServer = fingerprint ? await loadTrustedServer() : null;
  if (!isCurrent()) return;
  const alreadyTrusted =
    fingerprint !== null && savedServer !== null && savedServer.fingerprint === fingerprint;

  if (fingerprint && alreadyTrusted) {
    await enqueueStorage(async () => {
      if (isCurrent()) await saveTrustedServer({ serverId: ack.serverId, fingerprint });
    });
    if (!isCurrent()) return;
  }

  apply({
    status: "connected",
    serverId: ack.serverId,
    serverLabel: ack.daemon.label ?? label ?? null,
    serverVersion: ack.serverVersion,
    fingerprint,
    trusted: daemonTrusted || alreadyTrusted,
    error: null,
    reconnectAttempt: 0,
  });

  const saved: SavedConnection = { endpoint, label: label ?? "" };
  await enqueueStorage(async () => {
    if (isCurrent()) await saveConnection(saved);
  });
  if (isCurrent()) apply({ saved });
}

export const useConnectionStore = create<ConnectionState>((set, get) => ({
  status: "idle",
  error: null,
  serverId: null,
  serverLabel: null,
  serverVersion: null,
  fingerprint: null,
  trusted: false,
  client: null,
  endpoint: null,
  reconnectAttempt: 0,
  workspaces: new Map(),
  sessions: new Map(),
  selectedSessions: new Map(),
  events: new Map(),
  saved: null,
  hydrated: false,

  async hydrate() {
    try {
      const saved = await loadSavedConnection();
      set({ saved });
      if (saved) {
        await get().connect({ endpoint: saved.endpoint, label: saved.label });
      }
    } finally {
      set({ hydrated: true });
    }
  },

  async connect({ endpoint, label }) {
    const attempt = (connectAttempt += 1);
    get().client?.close();

    set({
      status: "connecting",
      error: null,
      endpoint,
      serverId: null,
      serverLabel: label ?? null,
      serverVersion: null,
      fingerprint: null,
      trusted: false,
      client: null,
      workspaces: new Map(),
      sessions: new Map(),
      selectedSessions: new Map(),
      events: new Map(),
      reconnectAttempt: 0,
    });

    const client = new SupaplaneClient({
      endpoint,
      clientId: makeClientId(),
      clientType: "mobile",
      capabilities: { reconnect: true, binaryFrames: false },
    });
    bindMobileClient(client, attempt, set, get().recordEvent);
    let generation = 0;
    let accepting: Promise<void> | undefined;
    const reportConnectionError = (err: unknown): void => {
      const message = err instanceof Error ? err.message : String(err);
      set({ status: "error", error: message, client: null });
    };

    client.on("close", () => {
      generation += 1;
    });
    client.on("open", (ack) => {
      if (!attemptIsCurrent(attempt)) return;
      const opened = (generation += 1);
      const isCurrent = (): boolean => attemptIsCurrent(attempt) && generation === opened;
      accepting = publishAcceptedConnection({ isCurrent, ack, endpoint, label, apply: set }).catch(
        (err: unknown) => {
          if (isCurrent()) reportConnectionError(err);
        },
      );
      void restoreSnapshot(client, isCurrent, set);
    });
    set({ client });

    try {
      await client.connect();
      await accepting;
    } catch (err) {
      if (attemptIsCurrent(attempt)) reportConnectionError(err);
    }
  },

  disconnect() {
    connectAttempt += 1;
    get().client?.close();
    set({
      status: "disconnected",
      client: null,
      workspaces: new Map(),
      sessions: new Map(),
      selectedSessions: new Map(),
      events: new Map(),
    });
  },

  async forget() {
    connectAttempt += 1;
    const client = get().client;
    set({
      status: "idle",
      error: null,
      serverId: null,
      serverLabel: null,
      serverVersion: null,
      fingerprint: null,
      trusted: false,
      client: null,
      endpoint: null,
      reconnectAttempt: 0,
      workspaces: new Map(),
      sessions: new Map(),
      selectedSessions: new Map(),
      events: new Map(),
      saved: null,
    });
    client?.close();
    await enqueueStorage(async () => {
      await clearConnection();
      await clearTrustedServer();
    });
  },

  selectSession(workspaceId, sessionId) {
    set((state) => {
      if (state.sessions.get(sessionId)?.workspaceId !== workspaceId) return state;
      const selectedSessions = new Map(state.selectedSessions);
      selectedSessions.set(workspaceId, sessionId);
      return { selectedSessions };
    });
  },

  recordEvent(event) {
    set((state) => {
      const next = new Map(state.events);
      const list = next.get(event.sessionId) ?? [];
      next.set(event.sessionId, upsertPermissionEvent(list, event));
      return { events: next };
    });
  },

  clearEvents(sessionId) {
    set((state) => {
      if (!state.events.has(sessionId)) return state;
      const next = new Map(state.events);
      next.delete(sessionId);
      return { events: next };
    });
  },
}));
