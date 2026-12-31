import {
  type AgentEvent,
  type ClientCommand,
  type CoordinatorEnsureArgs,
  type Envelope,
  type HelloAckMessage,
  type ProjectState,
  type ReviewerSpawnArgs,
  type RpcRequest,
  type RpcResponse,
  type ServerEvent,
  type SessionState,
  type WorkerListArgs,
  type WorkerMessageArgs,
  type WorkerReport,
  type WorkerReportArgs,
  type WorkerRouteFeedbackArgs,
  type WorkerSpawnArgs,
  type WorkerStopArgs,
  type WorkspaceState,
  SupaplaneError,
} from "@echohello/protocol";

import { WsDriver } from "./ws-driver.js";
import type {
  SupaplaneClientOptions,
  SupaplaneClientListener,
  SupaplaneClientEventMap,
  Unsubscribe,
} from "./types.js";

interface RpcPending {
  resolve: (value: unknown) => void;
  reject: (err: unknown) => void;
}

const REQUEST_ID_RADIX = 36;
const REQUEST_ID_RANDOM_SLICE_END = 10;

export type { SupaplaneClientOptions };

/**
 * High-level facade over the Supaplane daemon protocol.
 *
 * Wraps `WsDriver` and adds:
 *  - typed RPC with promise-based request/response correlation
 *  - ergonomic helpers for the common one-way commands (`session.send`, etc.)
 *  - typed event subscriptions (`onAgentEvent`, `onWorkspaceState`, ...)
 *
 * Lifecycle:
 *  - construct
 *  - `await connect()` resolves once `hello_ack` is received
 *  - an explicit hello rejection rejects `connect()` and stops automatic retries
 *  - subscribe / send commands
 *  - `close()` on teardown
 */
export class SupaplaneClient {
  #driver: WsDriver;
  #rpcPending = new Map<string, RpcPending>();
  #serverEventListeners = new Set<(event: ServerEvent) => void>();
  #connectedPromise: Promise<HelloAckMessage>;
  #resolveConnected!: (helloAck: HelloAckMessage) => void;
  #rejectConnected!: (err: unknown) => void;

  constructor(options: SupaplaneClientOptions) {
    this.#connectedPromise = new Promise<HelloAckMessage>((resolve, reject) => {
      this.#resolveConnected = resolve;
      this.#rejectConnected = reject;
    });
    const capabilities = {
      reconnect: true,
      binaryFrames: true,
      compressedStreams: false,
      voiceInput: false,
      pushNotifications: false,
      webauthn: false,
      // This package parses `project_state` / `worker_report` and replays its
      // topic subscriptions after every `hello`.
      coordinationEvents: true,
      topicSubscriptions: true,
      ...options.capabilities,
    };
    this.#driver = new WsDriver({
      endpoint: options.endpoint,
      clientId: options.clientId,
      clientType: options.clientType,
      capabilities,
      ...(options.authToken ? { authToken: options.authToken } : {}),
      reconnect: options.reconnect ?? true,
      ...(options.maxReconnectAttempts !== undefined
        ? { maxReconnectAttempts: options.maxReconnectAttempts }
        : {}),
      ...(options.reconnectBackoffMs !== undefined
        ? { reconnectBackoffMs: options.reconnectBackoffMs }
        : {}),
      onEnvelope: (envelope: Envelope): void => {
        this.#onEnvelope(envelope);
      },
      onHandshakeRejected: (error: SupaplaneError): void => {
        this.#rejectConnected(error);
      },
    });
    if (options.reconnect === false) {
      this.#driver.on("close", () => {
        this.#rejectConnected(
          new SupaplaneError({ code: "unknown", message: "WebSocket closed before hello_ack" }),
        );
      });
    }
    this.#driver.on("exhausted", () => {
      this.#rejectConnected(
        new SupaplaneError({ code: "unknown", message: "WebSocket reconnect attempts exhausted" }),
      );
    });
  }

  connect(): Promise<HelloAckMessage> {
    this.#driver.connect();
    return this.#connectedPromise;
  }

  get helloAck(): HelloAckMessage | null {
    return this.#driver.helloAck;
  }

  get isConnected(): boolean {
    return this.#driver.isConnected;
  }

  close(): void {
    this.#rejectConnected(new Error("Client closed before hello_ack"));
    for (const pending of this.#rpcPending.values()) {
      pending.reject(new Error("Client closed"));
    }
    this.#rpcPending.clear();
    this.#driver.close();
  }

  on<E extends keyof SupaplaneClientEventMap>(
    event: E,
    listener: SupaplaneClientListener<E>,
  ): Unsubscribe {
    return this.#driver.on(event, listener);
  }

  onServerEvent(listener: (event: ServerEvent) => void): Unsubscribe {
    this.#serverEventListeners.add(listener);
    return () => this.#serverEventListeners.delete(listener);
  }

  onAgentEvent(listener: (event: AgentEvent) => void): Unsubscribe {
    return this.onServerEvent((serverEvent) => {
      if (serverEvent.kind === "event") listener(serverEvent.event);
    });
  }

  onWorkspaceState(listener: (workspace: WorkspaceState) => void): Unsubscribe {
    return this.onServerEvent((serverEvent) => {
      if (serverEvent.kind === "workspace_state") listener(serverEvent.workspace);
    });
  }

  onProjectState(listener: (project: ProjectState) => void): Unsubscribe {
    return this.onServerEvent((serverEvent) => {
      if (serverEvent.kind === "project_state") listener(serverEvent.project);
    });
  }

  onSessionState(listener: (session: SessionState) => void): Unsubscribe {
    return this.onServerEvent((serverEvent) => {
      if (serverEvent.kind === "session_state") listener(serverEvent.session);
    });
  }

  onWorkerReport(listener: (report: WorkerReport) => void): Unsubscribe {
    return this.onServerEvent((serverEvent) => {
      if (serverEvent.kind === "worker_report") listener(serverEvent.report);
    });
  }

  listProjects(): Promise<{ projects: ProjectState[] }> {
    return this.rpc<undefined, { projects: ProjectState[] }>("project.list");
  }

  ensureCoordinator(args: CoordinatorEnsureArgs): Promise<{
    project: ProjectState;
    workspace: WorkspaceState;
    session: SessionState;
  }> {
    return this.rpc("coordinator.ensure", args);
  }

  spawnWorker(args: WorkerSpawnArgs): Promise<{
    workspace: WorkspaceState;
    session: SessionState;
  }> {
    return this.rpc("worker.spawn", args);
  }

  listWorkers(args?: WorkerListArgs): Promise<{ sessions: SessionState[] }> {
    return this.rpc("worker.list", args ?? {});
  }

  messageWorker(args: WorkerMessageArgs): Promise<{
    delivered: "sent" | "steered" | "queued";
    queueDepth?: number;
    resumed: boolean;
  }> {
    return this.rpc("worker.message", args);
  }

  interruptWorker(sessionId: string): Promise<{ ok: true }> {
    return this.rpc("worker.interrupt", { sessionId });
  }

  stopWorker(args: WorkerStopArgs): Promise<{ session: SessionState }> {
    return this.rpc("worker.stop", args);
  }

  submitWorkerReport(args: WorkerReportArgs): Promise<{ report: WorkerReport }> {
    return this.rpc("worker.report", args);
  }

  routeFeedback(args: WorkerRouteFeedbackArgs): Promise<{
    session: SessionState;
    delivered: "sent" | "steered" | "queued";
    queueDepth?: number;
    resumed: boolean;
  }> {
    return this.rpc("worker.routeFeedback", args);
  }

  spawnReviewer(args: ReviewerSpawnArgs): Promise<{
    workspace: WorkspaceState;
    session: SessionState;
  }> {
    return this.rpc("reviewer.spawn", args);
  }

  sendCommand(cmd: ClientCommand): void {
    this.#driver.send({ cmd });
  }

  /** Send a typed RPC and await the matching response (correlated by `requestId`). */
  async rpc<TArgs = unknown, TResult = unknown>(rpc: string, args?: TArgs): Promise<TResult> {
    const requestId = makeRequestId();
    const request: RpcRequest = { rpc, requestId, ...(args !== undefined ? { args } : {}) };
    const promise = new Promise<TResult>((resolve, reject) => {
      this.#rpcPending.set(requestId, {
        resolve: resolve as (value: unknown) => void,
        reject,
      });
    });
    this.#driver.send(request);
    return promise;
  }

  #onEnvelope(envelope: Envelope): void {
    if ("type" in envelope) {
      if (envelope.type === "hello_ack") {
        this.#resolveConnected(envelope);
        return;
      }
    }
    if ("kind" in envelope && envelope.kind === "rpc_response") {
      const response = envelope as unknown as RpcResponse;
      const pending = this.#rpcPending.get(response.requestId);
      if (!pending) return;
      this.#rpcPending.delete(response.requestId);
      if (response.ok) {
        pending.resolve(response.result);
      } else {
        pending.reject(new Error(response.error?.message ?? `RPC ${response.rpc} failed`));
      }
      return;
    }
    if ("event" in envelope && envelope.event) {
      for (const listener of this.#serverEventListeners) {
        try {
          listener(envelope.event);
        } catch {
          /* swallow */
        }
      }
    }
  }
}

function makeRequestId(): string {
  return `req_${Math.random().toString(REQUEST_ID_RADIX).slice(2, REQUEST_ID_RANDOM_SLICE_END)}${Date.now().toString(REQUEST_ID_RADIX)}`;
}
