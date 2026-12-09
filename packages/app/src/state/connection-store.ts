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
  events: Map<string, AgentEvent[]>;

  saved: SavedConnection | null;

  hydrate: () => Promise<void>;
  connect: (input: { endpoint: string; label?: string }) => Promise<void>;
  disconnect: () => void;
  forget: () => Promise<void>;
  recordEvent: (event: AgentEvent) => void;
  clearEvents: (sessionId: string) => void;
}

const makeClientId = (): string =>
  `mobile-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;

function withPendingPermission(
  events: Map<string, AgentEvent[]>,
  session: SessionState,
): Map<string, AgentEvent[]> {
  const seeded = permissionEventFromSession(session);
  if (seeded === null) return events;
  const next = new Map(events);
  const list = next.get(session.sessionId) ?? [];
  next.set(session.sessionId, upsertPermissionEvent(list, seeded));
  return next;
}

function parseWorkspaceList(result: unknown): WorkspaceState[] {
  if (typeof result !== "object" || result === null || !("workspaces" in result)) {
    throw new Error("Invalid workspace.list result");
  }
  const { workspaces } = result;
  if (!Array.isArray(workspaces)) throw new Error("Invalid workspace.list result");
  return workspaces.map((workspace) => WorkspaceStateSchema.parse(workspace));
}

function parseSessionList(result: unknown): SessionState[] {
  if (typeof result !== "object" || result === null || !("sessions" in result)) {
    throw new Error("Invalid session.list result");
  }
  const { sessions } = result;
  if (!Array.isArray(sessions)) throw new Error("Invalid session.list result");
  return sessions.map((session) => SessionStateSchema.parse(session));
}

async function restoreSnapshot(args: {
  client: SupaplaneClient;
  label: string | undefined;
  generation: number;
  currentGeneration: () => number;
  isCurrentClient: () => boolean;
  setConnected: (ack: HelloAckMessage, trusted: boolean, fingerprint: string | null) => void;
  applyLists: (workspaces: WorkspaceState[], sessions: SessionState[]) => void;
  setSyncError: (message: string) => void;
  ack: HelloAckMessage;
}): Promise<void> {
  const fingerprint = args.ack.pairing?.serverPublicKeyFingerprint ?? null;
  const trusted = args.ack.pairing?.trusted ?? false;
  const savedServer = fingerprint ? await loadTrustedServer() : null;
  const isTrusted =
    fingerprint !== null && savedServer !== null && savedServer.fingerprint === fingerprint;

  if (fingerprint && isTrusted) {
    await saveTrustedServer({ serverId: args.ack.serverId, fingerprint });
  }

  if (args.generation !== args.currentGeneration() || !args.isCurrentClient()) return;

  args.setConnected(args.ack, trusted || isTrusted, fingerprint);

  try {
    const [workspaceResult, sessionResult] = await Promise.all([
      args.client.rpc("workspace.list"),
      args.client.rpc("session.list"),
    ]);
    if (args.generation !== args.currentGeneration() || !args.isCurrentClient()) return;
    args.applyLists(parseWorkspaceList(workspaceResult), parseSessionList(sessionResult));
  } catch (err) {
    if (args.generation !== args.currentGeneration() || !args.isCurrentClient()) return;
    const message = err instanceof Error ? err.message : String(err);
    args.setSyncError(`Failed to restore session state: ${message}`);
  }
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
  events: new Map(),
  saved: null,

  async hydrate() {
    const saved = await loadSavedConnection();
    set({ saved });
    if (saved) {
      await get().connect({ endpoint: saved.endpoint, label: saved.label });
    }
  },

  async connect({ endpoint, label }) {
    const previous = get().client;
    previous?.close();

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
      events: new Map(),
      reconnectAttempt: 0,
    });

    const client = new SupaplaneClient({
      endpoint,
      clientId: makeClientId(),
      clientType: "mobile",
      capabilities: { reconnect: true, binaryFrames: false },
    });

    let snapshotGeneration = 0;

    client.on("error", (err) => {
      set({ status: "error", error: err.message });
    });
    client.on("reconnecting", ({ attempt }) => {
      set({ status: "reconnecting", reconnectAttempt: attempt });
    });
    client.on("exhausted", () => {
      set({ status: "exhausted", error: "Reconnect attempts exhausted" });
    });

    client.onAgentEvent((event) => {
      get().recordEvent(event);
    });
    client.onWorkspaceState((workspace) => {
      set((state) => {
        const next = new Map(state.workspaces);
        next.set(workspace.workspaceId, workspace);
        return { workspaces: next };
      });
    });
    client.onSessionState((session) => {
      set((state) => {
        const sessions = new Map(state.sessions);
        sessions.set(session.sessionId, session);
        return {
          sessions,
          events: withPendingPermission(state.events, session),
        };
      });
    });

    client.on("open", (ack: HelloAckMessage) => {
      snapshotGeneration += 1;
      const generation = snapshotGeneration;
      void restoreSnapshot({
        client,
        label,
        generation,
        currentGeneration: () => snapshotGeneration,
        isCurrentClient: () => get().client === client,
        ack,
        setConnected: (hello, trusted, fingerprint) => {
          set({
            status: "connected",
            serverId: hello.serverId,
            serverLabel: hello.daemon.label ?? label ?? null,
            serverVersion: hello.serverVersion,
            fingerprint,
            trusted,
            error: null,
            reconnectAttempt: 0,
          });
        },
        applyLists: (workspaces, sessions) => {
          set((state) => {
            const workspaceMap = new Map(
              workspaces.map((workspace) => [workspace.workspaceId, workspace]),
            );
            const sessionMap = new Map(sessions.map((session) => [session.sessionId, session]));
            let events = state.events;
            for (const session of sessions) {
              events = withPendingPermission(events, session);
            }
            return { workspaces: workspaceMap, sessions: sessionMap, events };
          });
        },
        setSyncError: (message) => {
          set({ error: message });
        },
      });
    });

    set({ client });

    try {
      await client.connect();
      const saved: SavedConnection = { endpoint, label: label ?? "" };
      await saveConnection(saved);
      set({ saved });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      set({ status: "error", error: message, client: null });
    }
  },

  disconnect() {
    get().client?.close();
    set({
      status: "disconnected",
      client: null,
      workspaces: new Map(),
      sessions: new Map(),
      events: new Map(),
    });
  },

  async forget() {
    get().client?.close();
    await clearConnection();
    set({
      status: "idle",
      client: null,
      endpoint: null,
      serverId: null,
      serverLabel: null,
      serverVersion: null,
      fingerprint: null,
      trusted: false,
      workspaces: new Map(),
      sessions: new Map(),
      events: new Map(),
      saved: null,
      error: null,
    });
  },

  recordEvent(event) {
    set((state) => {
      const next = new Map(state.events);
      const list = next.get(event.sessionId) ?? [];
      next.set(
        event.sessionId,
        event.type === "permission_request" ? upsertPermissionEvent(list, event) : [...list, event],
      );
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
