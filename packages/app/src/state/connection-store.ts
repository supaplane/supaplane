import type { SupaplaneClient } from "@echohello/client";
import type {
  AgentEvent,
  HelloAckMessage,
  SessionState,
  WorkspaceState,
} from "@echohello/protocol";
import { create } from "zustand";

import {
  connectionFailureRecovery,
  unreachableHostRecovery,
} from "../direct-connection-guidance.js";
import {
  clearConnection,
  clearTrustedServer,
  loadSavedConnection,
  loadTrustedServer,
  saveConnection,
  saveTrustedServer,
  type SavedConnection,
} from "../storage.js";
import { createMobileClient } from "./mobile-client.js";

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

function bindMobileClient(
  client: SupaplaneClient,
  attempt: number,
  apply: (update: ConnectionUpdate) => void,
): void {
  client.on("error", (err) => {
    if (!attemptIsCurrent(attempt)) return;
    apply((state) =>
      state.status === "connected"
        ? { status: "error", error: err.message }
        : { status: "error", error: connectionFailureRecovery(err) },
    );
  });
  client.on("reconnecting", ({ attempt: reconnectAttempt }) => {
    if (!attemptIsCurrent(attempt)) return;
    apply({ status: "reconnecting", reconnectAttempt });
  });
  client.on("exhausted", () => {
    if (!attemptIsCurrent(attempt)) return;
    apply({ status: "exhausted", error: unreachableHostRecovery() });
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
      return { sessions: next };
    });
  });
}

interface AcceptedConnection {
  attempt: number;
  ack: HelloAckMessage;
  endpoint: string;
  label: string | undefined;
  apply: (update: Partial<ConnectionState>) => void;
}

async function publishAcceptedConnection(input: AcceptedConnection): Promise<void> {
  const { attempt, ack, endpoint, label, apply } = input;
  if (!attemptIsCurrent(attempt)) return;
  const fingerprint = ack.pairing?.serverPublicKeyFingerprint ?? null;
  const daemonTrusted = ack.pairing?.trusted ?? false;
  const savedServer = fingerprint ? await loadTrustedServer() : null;
  if (!attemptIsCurrent(attempt)) return;
  const alreadyTrusted =
    fingerprint !== null && savedServer !== null && savedServer.fingerprint === fingerprint;

  if (fingerprint && alreadyTrusted) {
    await enqueueStorage(() => saveTrustedServer({ serverId: ack.serverId, fingerprint }));
    if (!attemptIsCurrent(attempt)) {
      await enqueueStorage(() => clearTrustedServer());
      return;
    }
  }

  apply({
    status: "connected",
    serverId: ack.serverId,
    serverLabel: ack.daemon.label ?? label ?? null,
    serverVersion: ack.serverVersion,
    fingerprint,
    trusted: daemonTrusted || alreadyTrusted,
  });

  const saved: SavedConnection = { endpoint, label: label ?? "" };
  await enqueueStorage(() => saveConnection(saved));
  if (!attemptIsCurrent(attempt)) {
    await enqueueStorage(() => clearConnection());
    return;
  }
  apply({ saved });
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

  async hydrate(): Promise<void> {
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

  async connect({ endpoint, label }): Promise<void> {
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

    const client = createMobileClient(endpoint);
    bindMobileClient(client, attempt, set);
    set({ client });

    try {
      const ack = await client.connect();
      await publishAcceptedConnection({ attempt, ack, endpoint, label, apply: set });
    } catch (err) {
      if (!attemptIsCurrent(attempt)) return;
      set({ status: "error", error: connectionFailureRecovery(err), client: null });
    }
  },

  disconnect(): void {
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

  async forget(): Promise<void> {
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
    await enqueueStorage(() => clearConnection());
    await enqueueStorage(() => clearTrustedServer());
  },

  selectSession(workspaceId, sessionId): void {
    set((state) => {
      if (state.sessions.get(sessionId)?.workspaceId !== workspaceId) return state;
      const selectedSessions = new Map(state.selectedSessions);
      selectedSessions.set(workspaceId, sessionId);
      return { selectedSessions };
    });
  },

  recordEvent(event): void {
    set((state) => {
      const next = new Map(state.events);
      const list = next.get(event.sessionId) ?? [];
      next.set(event.sessionId, [...list, event]);
      return { events: next };
    });
  },

  clearEvents(sessionId): void {
    set((state) => {
      if (!state.events.has(sessionId)) return state;
      const next = new Map(state.events);
      next.delete(sessionId);
      return { events: next };
    });
  },
}));
