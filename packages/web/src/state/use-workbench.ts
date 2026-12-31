import { useCallback, useEffect, useRef, useState } from "react";
import { SupaplaneClient } from "@echohello/client";
import {
  MediaDataSchema,
  MessageFinalSchema,
  ScheduledTaskSchema,
  type ScheduledTask,
  type TaskRequest,
  ProjectStateSchema,
  SessionStateSchema,
  SupaplaneError,
  AppStatusSchema,
  AppResultSchema,
  type AppCall,
  WorkspaceStateSchema,
  WorkspaceChangesSchema,
  type WorkspaceChangesArgs,
  type WorkspaceChanges,
  type ProjectState,
  type SessionState,
  type WorkspaceState,
  type ReviewerSpawnArgs,
  type WorkerMessageArgs,
  type WorkerStopArgs,
} from "@echohello/protocol";
import { createStore } from "zustand/vanilla";
import { useStore } from "zustand";
import { z } from "zod";
import {
  rendererConnection,
  validateEndpoint,
  WorkbenchError,
  type RendererConnection,
} from "./connection.js";
import {
  canSend,
  initialWorkbench,
  reduceWorkbench,
  type WorkbenchAction,
  type WorkbenchState,
} from "./workbench.js";

interface WorkbenchController {
  sessionMetadata: (serverId: string, args: unknown) => Promise<unknown>;
  searchHistory: (args: unknown) => Promise<unknown>;
  schedule?: (serverId: string, request: TaskRequest) => Promise<ScheduledTask[]>;
  state: WorkbenchState;
  connection: RendererConnection | null;
  operation: "workspace" | "session" | null;
  stoppingSessionId: string | null;
  /** Why the last `project.list` attempt failed, or null when projects are trustworthy. */
  projectError: string | null;
  /** Re-issues `project.list`; failures land in `projectError` rather than rejecting. */
  retryProjects: () => Promise<void>;
  readMedia: (sessionId: string, id: string) => Promise<z.infer<typeof MediaDataSchema>>;
  dispatch: (action: WorkbenchAction) => void;
  decideVisual: (requestId: string, decision: "allow" | "deny") => void;
  send: () => void;
  stop: () => void;
  openWorkspace: (cwd: string) => void;
  startSession: (workspaceId: string, providerId: string) => void;
  steerWorker: (sessionId: string, prompt: string) => Promise<void>;
  interruptWorker: (sessionId: string) => Promise<void>;
  stopWorker: (sessionId: string, removeWorktree?: boolean) => Promise<void>;
  requestReview: (targetSessionId: string, providerId: string) => Promise<void>;
  appStatus: (sessionId: string, appId: string) => Promise<boolean>;
  callApp: (request: AppCall) => Promise<z.infer<typeof AppResultSchema>>;
  reconnect: (endpoint?: string) => void;
  inspectChanges: (args: WorkspaceChangesArgs) => Promise<WorkspaceChanges>;
}

const ProjectListSchema = z.object({ projects: z.array(ProjectStateSchema) });
const WorkspaceListSchema = z.object({ workspaces: z.array(WorkspaceStateSchema) });
const SessionListSchema = z.object({
  replies: MessageFinalSchema.array().optional(),
  sessions: z.array(SessionStateSchema),
});
const DraftsSchema = z.record(z.string());

const DAEMON_RESPONSE_TIMEOUT_MS = 10_000;
const OPERATION_CONFIRM_TIMEOUT_MS = 15_000;

function readDrafts(endpoint: string): Record<string, string> {
  try {
    return DraftsSchema.parse(
      JSON.parse(localStorage.getItem(`supaplane:drafts:${endpoint}`) ?? "{}"),
    );
  } catch {
    return {};
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function withTimeout<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new WorkbenchError("The daemon did not respond. Reconnect to refresh its state."),
            ),
          DAEMON_RESPONSE_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** RPC surface used to load projects, kept narrow so it can be exercised without a socket. */
export type ProjectRpc = (rpc: string) => Promise<unknown>;

/**
 * Loads the project list and reports a failure instead of degrading it into an empty list,
 * so the UI can show the reason and offer a retry.
 */
export async function requestProjects(
  rpc: ProjectRpc,
  coordination: boolean | undefined,
): Promise<{ projects: ProjectState[]; error: string | null }> {
  if (!coordination) return { projects: [], error: null };
  try {
    return { projects: ProjectListSchema.parse(await rpc("project.list")).projects, error: null };
  } catch (error) {
    return { projects: [], error: errorMessage(error) };
  }
}

/** Transport surface the worker actions need. `SupaplaneClient` satisfies it. */
export interface WorkerClient {
  messageWorker(args: WorkerMessageArgs): Promise<unknown>;
  interruptWorker(sessionId: string): Promise<unknown>;
  stopWorker(args: WorkerStopArgs): Promise<unknown>;
  spawnReviewer(args: ReviewerSpawnArgs): Promise<unknown>;
}

function asError(error: unknown, fallback: string): Error {
  return error instanceof Error && error.message.trim() ? error : new WorkbenchError(fallback);
}

/** Sends one `worker.message` RPC. Rejects with the daemon's error instead of a global banner. */
export async function steerWorker(
  client: WorkerClient,
  sessionId: string,
  prompt: string,
): Promise<void> {
  try {
    await client.messageWorker({ sessionId, prompt, mode: "auto", attachments: [] });
  } catch (error) {
    throw asError(error, "The daemon could not deliver the message to the worker.");
  }
}

/** Sends one `worker.interrupt` RPC. */
export async function interruptWorker(client: WorkerClient, sessionId: string): Promise<void> {
  try {
    await client.interruptWorker(sessionId);
  } catch (error) {
    throw asError(error, "The daemon could not interrupt the worker.");
  }
}

/** Sends one `worker.stop` RPC. */
export async function stopWorker(
  client: WorkerClient,
  sessionId: string,
  removeWorktree = false,
): Promise<void> {
  try {
    await client.stopWorker({ sessionId, removeWorktree, deleteBranch: false });
  } catch (error) {
    throw asError(error, "The daemon could not stop the worker.");
  }
}

/** Sends one `reviewer.spawn` RPC for an explicitly chosen provider. */
export async function requestReview(
  client: WorkerClient,
  targetSessionId: string,
  providerId: string,
): Promise<void> {
  if (typeof providerId !== "string" || !providerId.trim()) {
    throw new WorkbenchError("Choose a provider to review with.");
  }
  try {
    await client.spawnReviewer({ targetSessionId, providerId });
  } catch (error) {
    throw asError(error, "The daemon could not start the reviewer.");
  }
}

export function useWorkbench(): WorkbenchController {
  const [store] = useState(() => createStore(() => initialWorkbench()));
  const state = useStore(store);
  const clientRef = useRef<SupaplaneClient | null>(null);
  const libraryRequest = useCallback(
    async (
      serverId: string | undefined,
      rpc: "session.metadata" | "transcript.search",
      args: unknown,
    ) => {
      const client = clientRef.current;
      const snapshot = store.getState();
      if (
        !serverId ||
        !client?.isConnected ||
        !snapshot.synchronised ||
        snapshot.hello?.serverId !== serverId
      ) {
        throw new WorkbenchError("Reconnect to access the session library.");
      }
      const result = await withTimeout(client.rpc(rpc, args));
      if (client !== clientRef.current || store.getState().hello?.serverId !== serverId) {
        throw new WorkbenchError("The daemon connection changed.");
      }
      return result;
    },
    [store],
  );
  const sessionMetadata = useCallback(
    (serverId: string, args: unknown) => libraryRequest(serverId, "session.metadata", args),
    [libraryRequest],
  );
  const searchHistory = useCallback(
    (args: unknown) => libraryRequest(state.hello?.serverId, "transcript.search", args),
    [libraryRequest, state.hello?.serverId],
  );
  const schedule = useCallback(
    async (serverId: string, request: TaskRequest) => {
      const current = clientRef.current;
      const snapshot = store.getState();
      if (
        !current?.isConnected ||
        !snapshot.synchronised ||
        snapshot.hello?.serverId !== serverId
      ) {
        throw new WorkbenchError("Reconnect to the original daemon to manage tasks.");
      }
      return ScheduledTaskSchema.array().parse(
        await withTimeout(current.rpc("task.schedule", request)),
      );
    },
    [store],
  );
  const endpointRef = useRef("");
  const [connection, setConnection] = useState<RendererConnection | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [customEndpoint, setCustomEndpoint] = useState<string | null>(null);
  const [operation, setOperation] = useState<"workspace" | "session" | null>(null);
  const [stoppingSessionId, setStoppingSessionId] = useState<string | null>(null);
  const stoppingRef = useRef<string | null>(null);
  const operationRef = useRef<typeof operation>(null);
  const operationTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const dispatch = useCallback(
    (action: WorkbenchAction) => store.setState(reduceWorkbench(store.getState(), action), true),
    [store],
  );

  const finishOperation = useCallback(() => {
    clearTimeout(operationTimer.current);
    operationRef.current = null;
    setOperation(null);
  }, []);

  useEffect(
    () =>
      store.subscribe((next, previous) => {
        if (!endpointRef.current || next.drafts === previous.drafts) return;
        try {
          localStorage.setItem(
            `supaplane:drafts:${endpointRef.current}`,
            JSON.stringify(next.drafts),
          );
        } catch {
          /* Drafts remain available in memory if device storage is unavailable. */
        }
      }),
    [store],
  );

  useEffect(() => {
    let disposed = false;
    let client: SupaplaneClient | null = null;
    let generation = 0;
    let live: {
      projects: ProjectState[];
      workspaces: WorkspaceState[];
      sessions: SessionState[];
    } | null = null;

    async function connect(): Promise<void> {
      try {
        const info = customEndpoint
          ? { endpoint: customEndpoint, clientType: "web" as const }
          : await rendererConnection(window.location, window.supaplaneDesktop);
        if (disposed) return;
        if (endpointRef.current !== info.endpoint) {
          endpointRef.current = info.endpoint;
          store.setState(initialWorkbench(readDrafts(info.endpoint)), true);
        }
        setConnection(info);
        client = new SupaplaneClient({
          ...info,
          clientId: `renderer-${crypto.randomUUID()}`,
          capabilities: { reconnect: true, binaryFrames: true },
        });
        const current = client;
        clientRef.current = current;
        current.on("open", async (hello) => {
          if (disposed) return;
          const snapshotGeneration = ++generation;
          dispatch({ type: "connected", hello });
          live = { projects: [], workspaces: [], sessions: [] };
          try {
            const [projectResult, workspaceResult, sessionResult] = await withTimeout(
              Promise.all([
                requestProjects((rpc) => current.rpc(rpc), hello.capabilities.coordination),
                current.rpc("workspace.list"),
                current.rpc("session.list", { includeVisuals: true }),
              ]),
            );
            if (disposed || snapshotGeneration !== generation) return;
            const { projects, error: projectFailure } = projectResult;
            const workspaces = WorkspaceListSchema.parse(workspaceResult).workspaces;
            const { sessions, replies } = SessionListSchema.parse(sessionResult);
            const buffered = live;
            const projectMap = new Map(projects.map((project) => [project.projectId, project]));
            const workspaceMap = new Map(
              workspaces.map((workspace) => [workspace.workspaceId, workspace]),
            );
            const sessionMap = new Map(sessions.map((session) => [session.sessionId, session]));
            for (const project of buffered?.projects ?? []) {
              projectMap.set(project.projectId, project);
            }
            for (const workspace of buffered?.workspaces ?? []) {
              workspaceMap.set(workspace.workspaceId, workspace);
            }
            for (const session of buffered?.sessions ?? []) {
              sessionMap.set(session.sessionId, session);
            }
            dispatch({
              type: "snapshot",
              // A failed project.list keeps whatever projects are already known.
              ...(projectFailure ? {} : { projects: [...projectMap.values()] }),
              workspaces: [...workspaceMap.values()],
              sessions: [...sessionMap.values()],
            });
            if (projectFailure) dispatch({ type: "projects-failed", message: projectFailure });
            if (replies) dispatch({ type: "restore", replies });
            live = null;
          } catch (error) {
            if (!disposed && snapshotGeneration === generation) {
              dispatch({ type: "sync-failed", message: errorMessage(error) });
            }
          }
        });
        current.on("close", () => {
          if (disposed) return;
          generation += 1;
          stoppingRef.current = null;
          setStoppingSessionId(null);
          dispatch({ type: "disconnected", reconnecting: true });
          if (operationRef.current) {
            dispatch({
              type: "error",
              message:
                "The connection closed before the action was confirmed. Check the workspace and session list before trying again.",
            });
          }
          finishOperation();
        });
        current.on("reconnecting", () => {
          if (!disposed) dispatch({ type: "disconnected", reconnecting: true });
        });
        current.on("exhausted", () => {
          if (!disposed) dispatch({ type: "disconnected", reconnecting: false });
        });
        current.on("error", (error) => {
          if (disposed) return;
          stoppingRef.current = null;
          setStoppingSessionId(null);
          const pending = Object.entries(store.getState().pending).find(
            ([, value]) => value.phase === "sending",
          );
          if (pending && error instanceof SupaplaneError) {
            dispatch({ type: "send-failed", sessionId: pending[0], message: error.message });
          } else dispatch({ type: "error", message: error.message });
          finishOperation();
        });
        current.onProjectState((project) => {
          if (disposed) return;
          live?.projects.push(project);
          dispatch({ type: "project", project });
        });
        current.onWorkerReport((report) => {
          if (!disposed) dispatch({ type: "report", report });
        });
        current.onWorkspaceState((workspace) => {
          if (disposed) return;
          live?.workspaces.push(workspace);
          dispatch({ type: "workspace", workspace });
          if (operationRef.current === "workspace") {
            dispatch({ type: "select-workspace", workspaceId: workspace.workspaceId });
            finishOperation();
          }
        });
        current.onSessionState((session) => {
          if (disposed) return;
          live?.sessions.push(session);
          dispatch({ type: "session", session });
          if (
            stoppingRef.current === session.sessionId &&
            !["running", "waiting"].includes(session.status)
          ) {
            stoppingRef.current = null;
            setStoppingSessionId(null);
          }
          if (operationRef.current === "session") {
            dispatch({ type: "select-session", sessionId: session.sessionId });
            finishOperation();
          }
        });
        current.onAgentEvent((event) => {
          if (!disposed) dispatch({ type: "event", event });
        });
        await current.connect();
      } catch (error) {
        if (!disposed) {
          dispatch({ type: "disconnected", reconnecting: false });
          dispatch({ type: "error", message: errorMessage(error) });
        }
      }
    }

    void connect();
    return (): void => {
      disposed = true;
      clearTimeout(operationTimer.current);
      client?.close();
      if (clientRef.current === client) clientRef.current = null;
    };
  }, [store, attempt, customEndpoint, dispatch, finishOperation]);

  function send(): void {
    const current = store.getState();
    const sessionId = current.selectedSessionId;
    const client = clientRef.current;
    if (!sessionId || operationRef.current || !client?.isConnected || !canSend(current)) return;
    const prompt = current.drafts[sessionId]?.trim();
    if (!prompt) return;
    dispatch({ type: "send", sessionId, entryId: crypto.randomUUID(), ts: Date.now() });
    try {
      client.sendCommand({ type: "session.send", sessionId, prompt, attachments: [] });
    } catch (error) {
      dispatch({ type: "send-failed", sessionId, message: errorMessage(error) });
    }
  }

  function stop(): void {
    const current = store.getState();
    if (!current.selectedSessionId || stoppingRef.current || current.connection !== "connected") {
      return;
    }
    stoppingRef.current = current.selectedSessionId;
    setStoppingSessionId(current.selectedSessionId);
    try {
      clientRef.current?.sendCommand({
        type: "session.abort",
        sessionId: current.selectedSessionId,
      });
    } catch (error) {
      stoppingRef.current = null;
      setStoppingSessionId(null);
      dispatch({ type: "error", message: errorMessage(error) });
    }
  }

  function startOperation(kind: "workspace" | "session"): void {
    if (
      operationRef.current ||
      store.getState().connection !== "connected" ||
      store.getState().loading ||
      !store.getState().synchronised ||
      Object.values(store.getState().pending).some((pending) => pending.phase === "sending") ||
      !clientRef.current?.isConnected
    ) {
      throw new WorkbenchError("Wait until the daemon is connected and synchronised.");
    }
    operationRef.current = kind;
    setOperation(kind);
    dispatch({ type: "error", message: null });
    operationTimer.current = setTimeout(() => {
      finishOperation();
      dispatch({
        type: "error",
        message:
          "The action has not been confirmed. Refresh the connection and check existing work before trying again.",
      });
    }, OPERATION_CONFIRM_TIMEOUT_MS);
  }

  function connectedClient(): SupaplaneClient {
    const current = clientRef.current;
    if (!current) throw new WorkbenchError("Wait until the daemon is connected and synchronised.");
    return current;
  }

  function openWorkspace(cwd: string): void {
    if (!cwd.trim()) throw new WorkbenchError("Choose a workspace directory.");
    startOperation("workspace");
    try {
      connectedClient().sendCommand({ type: "workspace.open", cwd: cwd.trim() });
    } catch (error) {
      finishOperation();
      throw error;
    }
  }

  function startSession(workspaceId: string, providerId: string): void {
    if (!store.getState().hello?.capabilities.providers.includes(providerId)) {
      throw new WorkbenchError("Choose an available provider.");
    }
    startOperation("session");
    try {
      connectedClient().sendCommand({ type: "session.start", workspaceId, providerId });
    } catch (error) {
      finishOperation();
      throw error;
    }
  }

  const inspectChanges = useCallback(async (args: WorkspaceChangesArgs) => {
    const client = clientRef.current;
    if (!client?.isConnected) throw new WorkbenchError("Connect to inspect changes.");
    return WorkspaceChangesSchema.parse(await withTimeout(client.rpc("workspace.changes", args)));
  }, []);

  const retryProjects = useCallback(async (): Promise<void> => {
    const current = clientRef.current;
    const hello = store.getState().hello;
    if (!current?.isConnected || !hello?.capabilities.coordination) {
      dispatch({ type: "projects-failed", message: "Reconnect to load projects." });
      return;
    }
    const { projects, error } = await requestProjects(
      (rpc) => withTimeout(current.rpc(rpc)),
      hello.capabilities.coordination,
    );
    // A newer connection owns the state; its snapshot already reported on projects.
    if (clientRef.current !== current) return;
    if (error) dispatch({ type: "projects-failed", message: error });
    else dispatch({ type: "projects-loaded", projects });
  }, [dispatch, store]);

  function reconnect(endpoint?: string): void {
    if (endpoint) setCustomEndpoint(validateEndpoint(endpoint));
    dispatch({ type: "disconnected", reconnecting: true });
    setAttempt((value) => value + 1);
  }

  return {
    schedule,
    sessionMetadata,
    searchHistory,
    state,
    connection,
    operation,
    stoppingSessionId,
    projectError: state.projectError,
    retryProjects,
    readMedia: useCallback(
      async (sessionId: string, id: string) =>
        MediaDataSchema.parse(await connectedClient().rpc("media.read", { sessionId, id })),
      [],
    ),
    dispatch,
    decideVisual: (requestId, decision) => {
      try {
        connectedClient().sendCommand({ type: "permission.resolve", requestId, decision });
      } catch (error) {
        dispatch({ type: "error", message: errorMessage(error) });
      }
    },
    send,
    stop,
    openWorkspace,
    startSession,
    steerWorker: useCallback(async (sessionId: string, prompt: string): Promise<void> => {
      await steerWorker(connectedClient(), sessionId, prompt);
    }, []),
    interruptWorker: useCallback(async (sessionId: string): Promise<void> => {
      await interruptWorker(connectedClient(), sessionId);
    }, []),
    stopWorker: useCallback(async (sessionId: string, removeWorktree = false): Promise<void> => {
      await stopWorker(connectedClient(), sessionId, removeWorktree);
    }, []),
    requestReview: useCallback(
      async (targetSessionId: string, providerId: string): Promise<void> => {
        await requestReview(connectedClient(), targetSessionId, providerId);
      },
      [],
    ),
    appStatus: useCallback(
      async (sessionId: string, appId: string) =>
        AppStatusSchema.parse(await connectedClient().rpc("app.status", { sessionId, appId }))
          .connected,
      [],
    ),
    callApp: useCallback(
      async (request: AppCall) =>
        AppResultSchema.parse(await connectedClient().rpc("app.call", request)),
      [],
    ),
    reconnect,
    inspectChanges,
  };
}
