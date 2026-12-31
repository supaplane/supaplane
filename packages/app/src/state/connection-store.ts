import type { SupaplaneClient } from "@echohello/client";
import {
  ProjectStateSchema,
  SessionStateSchema,
  WorkspaceStateSchema,
  type AgentEvent,
  type HelloAckMessage,
  type ProjectState,
  type SessionState,
  type WorkspaceState,
} from "@echohello/protocol";
import { create } from "zustand";

import type { LocalPrompt } from "../chat-transcript.js";
import {
  canSendFollowUp,
  shouldSendQueuedFollowUp,
  turnInProgress,
  type QueuedFollowUp,
} from "../chat-follow-up.js";
import {
  connectionFailureRecovery,
  unreachableHostRecovery,
} from "../direct-connection-guidance.js";
import {
  FLEET_EMPTY_STEER_MESSAGE,
  FLEET_OFFLINE_MESSAGE,
  fleetActionKey,
  fleetErrorMessage,
  type FleetAction,
} from "../fleet-control.js";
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

  projects: Map<string, ProjectState>;
  workspaces: Map<string, WorkspaceState>;
  sessions: Map<string, SessionState>;
  selectedSessions: Map<string, string>;
  events: Map<string, AgentEvent[]>;
  localPrompts: Map<string, LocalPrompt[]>;
  drafts: Map<string, string>;
  queuedFollowUps: Map<string, QueuedFollowUp>;
  sending: Set<string>;
  /** In-flight fleet actions, keyed by `fleetActionKey(action, sessionId)`. */
  fleetPending: Set<string>;
  /** Latest fleet action failure per session, shown inline in the fleet drawer. */
  fleetErrors: Map<string, string>;

  saved: SavedConnection | null;
  hydrated: boolean;

  hydrate: () => Promise<void>;
  connect: (input: { endpoint: string; label?: string }) => Promise<void>;
  disconnect: () => void;
  forget: () => Promise<void>;
  selectSession: (workspaceId: string, sessionId: string) => void;
  recordEvent: (event: AgentEvent) => void;
  updateDraft: (sessionId: string, text: string) => void;
  submitPrompt: (sessionId: string, text: string) => boolean;
  steerPrompt: (sessionId: string, text: string) => boolean;
  steerWorker: (sessionId: string, prompt: string) => Promise<void>;
  interruptWorker: (sessionId: string) => Promise<void>;
  stopWorker: (sessionId: string) => Promise<void>;
  requestReview: (targetSessionId: string, providerId: string) => Promise<void>;
  clearFleetError: (sessionId: string) => void;
  sendQueuedPrompt: (sessionId: string) => boolean;
  pauseQueuedPrompt: (sessionId: string) => void;
  cancelQueuedPrompt: (sessionId: string) => void;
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

function pauseFollowUps(state: ConnectionState): Partial<ConnectionState> {
  const queuedFollowUps = new Map(
    Array.from(state.queuedFollowUps, ([id, prompt]) => [id, { ...prompt, automatic: false }]),
  );
  return { queuedFollowUps, sending: new Set() };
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

function readList(result: unknown, key: "projects" | "workspaces" | "sessions"): unknown {
  return typeof result === "object" && result !== null ? Reflect.get(result, key) : undefined;
}

/**
 * Run one fleet action for one session.
 *
 * Duplicate taps are dropped while an action is in flight, failures are caught
 * and recorded as a per-session inline error, and the pending key is always
 * released so the action can be retried.
 */
async function runFleetAction(
  set: (update: ConnectionUpdate) => void,
  get: () => ConnectionState,
  action: FleetAction,
  sessionId: string,
  run: (client: SupaplaneClient) => Promise<void>,
): Promise<void> {
  const key = fleetActionKey(action, sessionId);
  const start = get();
  if (start.fleetPending.has(key)) return;
  const cleared = new Map(start.fleetErrors);
  cleared.delete(sessionId);
  set({ fleetPending: new Set(start.fleetPending).add(key), fleetErrors: cleared });

  const fail = (message: string): void => {
    set((state) => ({
      fleetErrors: new Map(state.fleetErrors).set(sessionId, message),
    }));
  };

  try {
    const client = get().client;
    if (!client || get().status !== "connected") {
      fail(FLEET_OFFLINE_MESSAGE);
      return;
    }
    await run(client);
  } catch (err) {
    fail(fleetErrorMessage(err, action));
  } finally {
    set((state) => {
      const fleetPending = new Set(state.fleetPending);
      fleetPending.delete(key);
      return { fleetPending };
    });
  }
}

async function restoreSnapshot(
  client: SupaplaneClient,
  isCurrent: () => boolean,
  apply: (update: ConnectionUpdate) => void,
): Promise<void> {
  try {
    const [projectResult, workspaceResult, sessionResult] = await Promise.all([
      client.helloAck?.capabilities.coordination
        ? client.rpc("project.list").catch(() => ({ projects: [] }))
        : Promise.resolve({ projects: [] }),
      client.rpc("workspace.list"),
      client.rpc("session.list"),
    ]);
    if (!isCurrent()) return;
    const projects = ProjectStateSchema.array().parse(readList(projectResult, "projects") ?? []);
    const workspaces = WorkspaceStateSchema.array().parse(readList(workspaceResult, "workspaces"));
    const sessions = SessionStateSchema.array().parse(readList(sessionResult, "sessions"));

    apply((state) => {
      let events = state.events;
      for (const session of sessions) {
        events = withPendingPermission(events, session);
      }
      return {
        projects: new Map(projects.map((project) => [project.projectId, project])),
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
  read: () => ConnectionState,
): void {
  client.on("error", (err) => {
    if (!attemptIsCurrent(attempt)) return;
    apply((state) => {
      const paused = pauseFollowUps(state);
      // The daemon answers a rejected command with an error envelope on a live
      // socket, so an established connection survives its own rejection.
      if (state.status === "connected") return { ...paused, error: err.message };
      return { ...paused, status: "error", error: connectionFailureRecovery(err) };
    });
  });
  client.on("reconnecting", ({ attempt: reconnectAttempt }) => {
    if (!attemptIsCurrent(attempt)) return;
    apply((state) => ({ ...pauseFollowUps(state), status: "reconnecting", reconnectAttempt }));
  });
  client.on("exhausted", () => {
    if (!attemptIsCurrent(attempt)) return;
    apply((state) => ({
      ...pauseFollowUps(state),
      status: "exhausted",
      error: unreachableHostRecovery(),
    }));
  });
  client.onAgentEvent((event) => {
    if (attemptIsCurrent(attempt)) read().recordEvent(event);
  });
  client.onProjectState((project) => {
    if (!attemptIsCurrent(attempt)) return;
    apply((state) => {
      const next = new Map(state.projects);
      next.set(project.projectId, project);
      return { projects: next };
    });
  });
  client.onWorkerReport((report) => {
    if (!attemptIsCurrent(attempt)) return;
    apply((state) => {
      const existing = state.sessions.get(report.sessionId);
      if (!existing) return {};
      const next = new Map(state.sessions);
      next.set(report.sessionId, {
        ...existing,
        latestReport: report,
        updatedAt: Math.max(existing.updatedAt, report.createdAt),
      });
      return { sessions: next };
    });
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
    const before = read();
    const { sessionId } = session;
    const previousStatus = before.sessions.get(sessionId)?.status;
    apply((state) => {
      const next = new Map(state.sessions);
      next.set(sessionId, session);
      const sending = new Set(state.sending);
      if (previousStatus !== session.status) sending.delete(sessionId);
      return { sessions: next, sending, events: withPendingPermission(state.events, session) };
    });
    if (
      before.status === "connected" &&
      shouldSendQueuedFollowUp(
        before.queuedFollowUps.get(sessionId),
        previousStatus,
        session.status,
      )
    ) {
      read().sendQueuedPrompt(sessionId);
    }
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
    if (!isCurrent()) {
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
    error: null,
    reconnectAttempt: 0,
  });

  const saved: SavedConnection = { endpoint, label: label ?? "" };
  await enqueueStorage(async () => {
    if (isCurrent()) await saveConnection(saved);
  });
  if (!isCurrent()) {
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
  projects: new Map(),
  workspaces: new Map(),
  sessions: new Map(),
  selectedSessions: new Map(),
  events: new Map(),
  localPrompts: new Map(),
  drafts: new Map(),
  queuedFollowUps: new Map(),
  sending: new Set(),
  fleetPending: new Set(),
  fleetErrors: new Map(),
  saved: null,
  hydrated: false,

  async hydrate(): Promise<void> {
    try {
      const attempt = connectAttempt;
      const saved = await loadSavedConnection();
      if (attempt !== connectAttempt) return;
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
      projects: new Map(),
      workspaces: new Map(),
      sessions: new Map(),
      selectedSessions: new Map(),
      events: new Map(),
      localPrompts: new Map(),
      drafts: new Map(),
      queuedFollowUps: new Map(),
      sending: new Set(),
      fleetPending: new Set(),
      fleetErrors: new Map(),
      reconnectAttempt: 0,
    });

    const client = createMobileClient(endpoint);
    bindMobileClient(client, attempt, set, get);
    let generation = 0;
    let accepting: Promise<void> | undefined;
    client.on("close", () => {
      generation += 1;
      if (attemptIsCurrent(attempt)) set(pauseFollowUps);
    });
    client.on("open", (ack) => {
      if (!attemptIsCurrent(attempt)) return;
      const opened = (generation += 1);
      const isCurrent = (): boolean => attemptIsCurrent(attempt) && generation === opened;
      accepting = publishAcceptedConnection({ isCurrent, ack, endpoint, label, apply: set }).catch(
        (err: unknown) => {
          if (!isCurrent()) return;
          set({ status: "error", error: connectionFailureRecovery(err), client: null });
        },
      );
      void restoreSnapshot(client, isCurrent, set);
    });
    set({ client });

    try {
      await client.connect();
      await accepting;
    } catch (err) {
      if (!attemptIsCurrent(attempt)) return;
      set({ status: "error", error: connectionFailureRecovery(err), client: null });
    }
  },

  disconnect(): void {
    connectAttempt += 1;
    get().client?.close();
    set({
      status: "disconnected",
      client: null,
      projects: new Map(),
      workspaces: new Map(),
      sessions: new Map(),
      selectedSessions: new Map(),
      events: new Map(),
      localPrompts: new Map(),
      drafts: new Map(),
      queuedFollowUps: new Map(),
      sending: new Set(),
      fleetPending: new Set(),
      fleetErrors: new Map(),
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
      projects: new Map(),
      workspaces: new Map(),
      sessions: new Map(),
      selectedSessions: new Map(),
      events: new Map(),
      localPrompts: new Map(),
      drafts: new Map(),
      queuedFollowUps: new Map(),
      sending: new Set(),
      fleetPending: new Set(),
      fleetErrors: new Map(),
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
      next.set(event.sessionId, upsertPermissionEvent(list, event));
      return { events: next };
    });
  },

  updateDraft(sessionId, text) {
    set((state) => {
      const drafts = new Map(state.drafts);
      if (text) drafts.set(sessionId, text);
      else drafts.delete(sessionId);
      return { drafts };
    });
  },

  submitPrompt(sessionId, text) {
    const state = get();
    const session = state.sessions.get(sessionId);
    if (
      !session ||
      state.status !== "connected" ||
      state.sending.has(sessionId) ||
      state.queuedFollowUps.has(sessionId)
    ) {
      return false;
    }
    if (turnInProgress(session.status)) {
      set({
        queuedFollowUps: new Map(state.queuedFollowUps).set(sessionId, { text, automatic: true }),
      });
      return true;
    }
    return (
      canSendFollowUp(session.status) &&
      deliverPrompt(state, sessionId, text, () => {
        set((current) => ({ sending: new Set(current.sending).add(sessionId) }));
        appendPrompt(sessionId, text);
      })
    );
  },

  steerPrompt(sessionId, text) {
    const state = get();
    const session = state.sessions.get(sessionId);
    if (
      !state.client ||
      state.status !== "connected" ||
      !session?.canSteer ||
      session.status !== "running" ||
      state.drafts.get(sessionId)?.trim() !== text ||
      !text
    ) {
      return false;
    }
    try {
      state.client.sendCommand({ type: "session.steer", sessionId, prompt: text });
    } catch {
      return false;
    }
    get().updateDraft(sessionId, "");
    appendPrompt(sessionId, text);
    return true;
  },

  async steerWorker(sessionId, prompt) {
    const text = prompt.trim();
    if (!text) {
      set((state) => ({
        fleetErrors: new Map(state.fleetErrors).set(sessionId, FLEET_EMPTY_STEER_MESSAGE),
      }));
      return;
    }
    await runFleetAction(set, get, "steer", sessionId, async (client) => {
      await client.messageWorker({ sessionId, prompt: text, mode: "auto", attachments: [] });
    });
  },

  async interruptWorker(sessionId) {
    await runFleetAction(set, get, "interrupt", sessionId, async (client) => {
      await client.interruptWorker(sessionId);
    });
  },

  async stopWorker(sessionId) {
    await runFleetAction(set, get, "stop", sessionId, async (client) => {
      await client.stopWorker({ sessionId, removeWorktree: false, deleteBranch: false });
    });
  },

  async requestReview(targetSessionId, providerId) {
    await runFleetAction(set, get, "review", targetSessionId, async (client) => {
      await client.spawnReviewer({ targetSessionId, providerId });
    });
  },

  clearFleetError(sessionId) {
    set((state) => {
      if (!state.fleetErrors.has(sessionId)) return state;
      const fleetErrors = new Map(state.fleetErrors);
      fleetErrors.delete(sessionId);
      return { fleetErrors };
    });
  },

  sendQueuedPrompt(sessionId) {
    const state = get();
    const queued = state.queuedFollowUps.get(sessionId);
    const session = state.sessions.get(sessionId);
    if (!queued || !session || !canSendFollowUp(session.status) || state.sending.has(sessionId)) {
      return false;
    }
    return deliverPrompt(state, sessionId, queued.text, () => {
      set((current) => ({ sending: new Set(current.sending).add(sessionId) }));
      get().cancelQueuedPrompt(sessionId);
      appendPrompt(sessionId, queued.text);
    });
  },

  pauseQueuedPrompt(sessionId) {
    const queued = get().queuedFollowUps.get(sessionId);
    if (!queued?.automatic) return;
    set((state) => ({
      queuedFollowUps: new Map(state.queuedFollowUps).set(sessionId, {
        ...queued,
        automatic: false,
      }),
    }));
  },

  cancelQueuedPrompt(sessionId) {
    set((state) => {
      const queuedFollowUps = new Map(state.queuedFollowUps);
      queuedFollowUps.delete(sessionId);
      return { queuedFollowUps };
    });
  },

  clearEvents(sessionId): void {
    set((state) => {
      if (!state.events.has(sessionId) && !state.localPrompts.has(sessionId)) return state;
      const events = new Map(state.events);
      events.delete(sessionId);
      const localPrompts = new Map(state.localPrompts);
      localPrompts.delete(sessionId);
      return { events, localPrompts };
    });
  },
}));

function deliverPrompt(
  state: ConnectionState,
  sessionId: string,
  prompt: string,
  onDelivered: () => void,
): boolean {
  if (!state.client || state.status !== "connected" || !prompt.trim()) return false;
  try {
    state.client.sendCommand({ type: "session.send", sessionId, prompt, attachments: [] });
  } catch {
    return false;
  }
  onDelivered();
  return true;
}

function appendPrompt(sessionId: string, text: string): void {
  useConnectionStore.setState((state) => {
    const localPrompts = new Map(state.localPrompts);
    const prompts = localPrompts.get(sessionId) ?? [];
    const afterEvents = state.events.get(sessionId)?.length ?? 0;
    localPrompts.set(sessionId, [...prompts, { afterEvents, text }]);
    return { localPrompts };
  });
}
