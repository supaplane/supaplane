import {
  ClientCapabilitiesSchema,
  type ClientCapabilities,
  type ClientType,
  type Envelope,
  type HelloAckMessage,
  HelloMessageSchema,
  type ServerEnvelope,
  ServerEnvelopeSchema,
  SupaplaneError,
  type ServerEvent,
} from "@echohello/protocol";

import type { SupaplaneClientListener, SupaplaneClientEventMap, Unsubscribe } from "./types.js";

const DEFAULT_MAX_RECONNECT_ATTEMPTS = 10;
const DEFAULT_RECONNECT_BACKOFF_MS = 500;

/**
 * Wildcard topic representing the unfiltered event stream. A client that
 * advertises `topicSubscriptions` is fail-closed server-side (an empty set
 * matches nothing), so the driver seeds this baseline to preserve the
 * historical firehose until the caller narrows it with explicit topics.
 * Sending `unsubscribe ["*"]` removes the baseline.
 */
const FIREHOSE_TOPIC = "*";

/**
 * Low-level WebSocket driver for the Supaplane daemon protocol.
 *
 * Encodes the wire envelope as a single JSON text frame per message (binary
 * frames for terminal I/O are out of scope for this scaffold; add when
 * terminal/PTY integration lands).
 *
 * Handles: connect, `hello`/`hello_ack` handshake, incoming envelope routing,
 * app-level ping/pong, and exponential-backoff reconnect.
 *
 * Use `SupaplaneClient` for the high-level facade with typed RPC + subscribe APIs.
 */
export class WsDriver {
  #endpoint: string;
  #clientId: string;
  #clientType: ClientType;
  #capabilities: ClientCapabilities;
  #authToken: string | undefined;
  #ws: WebSocket | null = null;
  #listeners = new Map<keyof SupaplaneClientEventMap, Set<(payload: unknown) => void>>();
  #incomingListeners = new Set<(event: ServerEvent) => void>();
  #reconnectEnabled: boolean;
  #maxReconnectAttempts: number;
  #reconnectBackoffMs: number;
  #attempt = 0;
  #helloAck: HelloAckMessage | null = null;
  #disposed = false;
  #topics = new Set<string>();
  #usingDefaultSubscription = false;
  #onEnvelope: ((envelope: Envelope) => void) | undefined;
  #onHandshakeRejected: ((error: SupaplaneError) => void) | undefined;

  constructor(args: {
    endpoint: string;
    clientId: string;
    clientType: ClientType;
    capabilities: ClientCapabilities;
    authToken?: string;
    reconnect?: boolean;
    maxReconnectAttempts?: number;
    reconnectBackoffMs?: number;
    onEnvelope?: (envelope: Envelope) => void;
    onHandshakeRejected?: (error: SupaplaneError) => void;
  }) {
    this.#endpoint = args.endpoint;
    this.#clientId = args.clientId;
    this.#clientType = args.clientType;
    this.#capabilities = args.capabilities;
    if (this.#capabilities.topicSubscriptions) {
      this.#topics.add(FIREHOSE_TOPIC);
      this.#usingDefaultSubscription = true;
    }
    this.#authToken = args.authToken;
    this.#reconnectEnabled = args.reconnect ?? true;
    this.#maxReconnectAttempts = args.maxReconnectAttempts ?? DEFAULT_MAX_RECONNECT_ATTEMPTS;
    this.#reconnectBackoffMs = args.reconnectBackoffMs ?? DEFAULT_RECONNECT_BACKOFF_MS;
    this.#onEnvelope = args.onEnvelope;
    this.#onHandshakeRejected = args.onHandshakeRejected;
  }

  connect(): void {
    if (this.#disposed || this.#ws) return;
    const ws = new WebSocket(this.#endpoint);
    let acknowledged = false;
    this.#ws = ws;
    ws.addEventListener("open", () => {
      const hello = HelloMessageSchema.parse({
        type: "hello",
        clientId: this.#clientId,
        clientType: this.#clientType,
        protocolVersion: 1,
        capabilities: ClientCapabilitiesSchema.parse(this.#capabilities),
        ...(this.#authToken ? { authToken: this.#authToken } : {}),
      });
      ws.send(JSON.stringify(hello));
    });
    ws.addEventListener("message", (evt) => {
      if (this.#disposed) return;
      let envelope: ServerEnvelope;
      try {
        const data =
          typeof evt.data === "string"
            ? evt.data
            : new TextDecoder().decode(evt.data as ArrayBuffer);
        envelope = ServerEnvelopeSchema.parse(JSON.parse(data) as unknown);
      } catch (cause) {
        this.#emit(
          "error",
          new SupaplaneError({ code: "bad_request", message: "Invalid server envelope", cause }),
        );
        return;
      }
      if ("type" in envelope && envelope.type === "error") {
        const error = new SupaplaneError(envelope);
        if (!acknowledged) {
          this.#disposed = true;
          this.#onHandshakeRejected?.(error);
        }
        this.#emit("error", error);
        return;
      }
      this.#onEnvelope?.(envelope);
      if ("type" in envelope && envelope.type === "hello_ack") {
        acknowledged = true;
        this.#attempt = 0;
        this.#helloAck = envelope;
        this.#replaySubscriptions(ws);
        this.#emit("open", envelope);
        return;
      }
      if ("event" in envelope && envelope.event) {
        this.#routeServerEvent(envelope.event);
      }
    });
    ws.addEventListener("error", () => {
      this.#emit("error", new Error(`WebSocket error connecting to ${this.#endpoint}`));
    });
    ws.addEventListener("close", (evt) => {
      this.#ws = null;
      this.#emit("close", { code: evt.code, reason: evt.reason });
      if (this.#disposed || !this.#reconnectEnabled) return;
      if (this.#attempt >= this.#maxReconnectAttempts) {
        this.#emit("exhausted", undefined);
        return;
      }
      this.#attempt += 1;
      const delay = this.#reconnectBackoffMs * 2 ** (this.#attempt - 1);
      this.#emit("reconnecting", { attempt: this.#attempt, delayMs: delay });
      setTimeout(() => this.connect(), delay);
    });
  }

  /** Send a typed envelope over the WebSocket. Throws if not yet connected. */
  send(envelope: Envelope): void {
    if (!this.#ws || this.#ws.readyState !== WebSocket.OPEN) {
      throw new Error("Supaplane WS driver is not connected");
    }
    const removeDefault = this.#trackSubscriptions(envelope);
    if (removeDefault) {
      this.#ws.send(JSON.stringify({ cmd: { type: "unsubscribe", topics: [FIREHOSE_TOPIC] } }));
    }
    this.#ws.send(JSON.stringify(envelope));
  }

  /**
   * Topics currently subscribed on the daemon. Tracked locally so they can be
   * replayed after every `hello_ack`, including after a reconnect.
   */
  get subscribedTopics(): readonly string[] {
    return [...this.#topics];
  }

  /** The most recent `hello_ack` from the server (null until connected). */
  get helloAck(): HelloAckMessage | null {
    return this.#helloAck;
  }

  get isConnected(): boolean {
    return this.#ws?.readyState === WebSocket.OPEN;
  }

  on<E extends keyof SupaplaneClientEventMap>(
    event: E,
    listener: SupaplaneClientListener<E>,
  ): Unsubscribe {
    const set = this.#listeners.get(event) ?? new Set();
    set.add(listener as (payload: unknown) => void);
    this.#listeners.set(event, set);
    return () => set.delete(listener as (payload: unknown) => void);
  }

  /** Subscribe to incoming server events (post-`hello_ack`). */
  onServerEvent(listener: (event: ServerEvent) => void): Unsubscribe {
    this.#incomingListeners.add(listener);
    return () => this.#incomingListeners.delete(listener);
  }

  close(): void {
    this.#disposed = true;
    this.#reconnectEnabled = false;
    this.#ws?.close();
    this.#ws = null;
  }

  #routeServerEvent(event: ServerEvent): void {
    for (const listener of this.#incomingListeners) {
      try {
        listener(event);
      } catch (err) {
        this.#emit("error", err instanceof Error ? err : new Error(String(err)));
      }
    }
  }

  /** Mirror `subscribe` / `unsubscribe` commands so they survive a reconnect. */
  #trackSubscriptions(envelope: Envelope): boolean {
    if (!("cmd" in envelope)) return false;
    const cmd = envelope.cmd;
    let removeDefault = false;
    if (cmd.type === "subscribe") {
      if (cmd.topics.length > 0) {
        // Preserve the pre-capability API: a first explicit, non-wildcard
        // subscription narrows the stream instead of adding to a firehose.
        if (this.#usingDefaultSubscription && !cmd.topics.includes(FIREHOSE_TOPIC)) {
          this.#topics.delete(FIREHOSE_TOPIC);
          removeDefault = true;
        }
        this.#usingDefaultSubscription = false;
      }
      for (const topic of cmd.topics) this.#topics.add(topic);
    } else if (cmd.type === "unsubscribe") {
      if (cmd.topics.includes(FIREHOSE_TOPIC)) this.#usingDefaultSubscription = false;
      for (const topic of cmd.topics) this.#topics.delete(topic);
    }
    return removeDefault;
  }

  /**
   * Re-send the tracked topic set on a freshly acknowledged socket. The daemon
   * starts every connection with an empty subscription set, so a capable
   * client that reconnects without replaying would silently receive nothing.
   * The tracked set includes the wildcard firehose baseline unless the caller
   * explicitly unsubscribed it, so both default and topic-scoped clients are
   * restored to their pre-disconnect routing.
   */
  #replaySubscriptions(ws: WebSocket): void {
    if (this.#topics.size === 0) return;
    const topics = [...this.#topics];
    ws.send(JSON.stringify({ cmd: { type: "subscribe", topics } }));
  }

  #emit<E extends keyof SupaplaneClientEventMap>(
    event: E,
    payload: SupaplaneClientEventMap[E],
  ): void {
    const set = this.#listeners.get(event);
    if (!set) return;
    for (const listener of set) {
      try {
        listener(payload);
      } catch {
        /* swallow listener errors to keep the driver alive */
      }
    }
  }
}
