import type { Server as HttpServer, IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import type { Logger } from "pino";
import {
  type ClientCapabilities,
  ClientCapabilitiesSchema,
  type ClientCommand,
  ClientCommandSchema,
  type ClientType,
  EnvelopeSchema,
  type HelloAckMessage,
  isCoordinationOnlyEvent,
  type RpcRequest,
  type RpcResponse,
  type ServerEnvelope,
  type ServerEvent,
} from "@echohello/protocol";

import { handleHello, type DaemonIdentity } from "./handshake.js";

const WS_CLOSE_POLICY_VIOLATION = 1008;

interface SessionRecord {
  clientId: string;
  clientType: ClientType;
  socket: WebSocket;
  connectedAt: number;
  subscribedTopics: Set<string>;
  /** Capabilities advertised in `hello`. Absent flags default to `false`. */
  capabilities: ClientCapabilities;
}

export interface WebsocketServerOptions {
  httpServer: HttpServer;
  logger: Logger;
  identity: DaemonIdentity;
  authToken?: string;
  daemonLabel?: string;
  serverVersion: string;
  onCommand?: (cmd: ClientCommand, session: SessionRecord) => void;
  onRpc?: (req: RpcRequest, session: SessionRecord) => Promise<RpcResponse>;
  /** Provider ids advertised in the `hello_ack` capabilities. */
  providers?: readonly string[];
  projectContext?: boolean;
}

/**
 * Attach a WebSocket server to an existing HTTP server, perform the
 * `hello`/`hello_ack` handshake, and route incoming envelopes to
 * subscribers / command handlers.
 *
 * The server is append-only (backward-compatible envelope additions) and
 * forwards the server's `ServerEvent` stream back to the client over the
 * same socket.
 */
export class SupaplaneWebsocketServer {
  #wss: WebSocketServer;
  #sessions = new Map<WebSocket, SessionRecord>();
  #logger: Logger;
  #identity: DaemonIdentity;
  #authToken: string | undefined;
  #serverVersion: string;
  #daemonLabel: string | undefined;
  #onCommand?: (cmd: ClientCommand, session: SessionRecord) => void;
  #onRpc?: (req: RpcRequest, session: SessionRecord) => Promise<RpcResponse>;
  #providers: readonly string[];
  #projectContext: boolean;

  constructor(options: WebsocketServerOptions) {
    this.#logger = options.logger.child({ module: "ws-server" });
    this.#identity = options.identity;
    this.#authToken = options.authToken;
    this.#serverVersion = options.serverVersion;
    this.#daemonLabel = options.daemonLabel;
    this.#providers = options.providers ?? [];
    this.#projectContext = options.projectContext ?? false;
    if (options.onCommand) {
      this.#onCommand = options.onCommand;
    }
    this.#wss = new WebSocketServer({ noServer: true });
    this.#wss.on("connection", (socket, request) => this.#onConnection(socket, request));
    options.httpServer.on("upgrade", (request, socket, head) => {
      const url = request.url ?? "/";
      const { origin, host } = request.headers;
      if (
        origin !== undefined &&
        (!host || (origin !== `http://${host}` && origin !== `https://${host}`))
      ) {
        socket.destroy();
        return;
      }
      if (!url.startsWith("/ws") && url !== "/") {
        socket.destroy();
        return;
      }
      this.#wss.handleUpgrade(request, socket as Duplex, head, (ws) => {
        this.#wss.emit("connection", ws, request);
      });
    });
  }

  get sessions(): ReadonlyMap<WebSocket, SessionRecord> {
    return this.#sessions;
  }

  close(): void {
    this.#wss.close();
    for (const socket of this.#wss.clients) {
      socket.terminate();
    }
  }

  /** Install the command handler after construction (breaks the daemon/dispatcher init cycle). */
  setCommandHandler(handler: (cmd: ClientCommand, session: SessionRecord) => void): void {
    this.#onCommand = handler;
  }

  /** Install the RPC handler after construction. */
  setRpcHandler(handler: (req: RpcRequest, session: SessionRecord) => Promise<RpcResponse>): void {
    this.#onRpc = handler;
  }

  /**
   * Broadcast a server event to connected sessions.
   *
   * Coordination-only event kinds (`project_state`, `worker_report`) are
   * withheld from sessions that do not advertise `coordinationEvents`, because
   * a v1 client built before those kinds shipped fails to parse the envelope.
   *
   * Topic filtering:
   * - Sessions that advertise `topicSubscriptions` are always scoped: an event
   *   is delivered only when one of its topics (or `"*"`) is subscribed, so a
   *   reconnect that has not replayed its subscriptions yet never widens back
   *   into a firehose.
   * - Legacy sessions keep the original behaviour: an empty subscription set
   *   receives everything, untagged events are always delivered, and a
   *   non-empty set still matches on topic (or `"*"`).
   */
  broadcast(event: ServerEvent, topics?: readonly string[]): void {
    const payload = JSON.stringify({ event });
    const coordinationOnly = isCoordinationOnlyEvent(event);
    const hasTopics = topics !== undefined && topics.length > 0;
    for (const [socket, session] of this.#sessions) {
      if (socket.readyState !== socket.OPEN) continue;
      if (coordinationOnly && !session.capabilities.coordinationEvents) continue;
      if (!this.#delivers(session, topics, hasTopics)) continue;
      socket.send(payload);
    }
  }

  #delivers(
    session: SessionRecord,
    topics: readonly string[] | undefined,
    hasTopics: boolean,
  ): boolean {
    if (session.subscribedTopics.has("*")) return true;
    if (session.capabilities.topicSubscriptions) {
      if (!hasTopics || topics === undefined) return false;
      return topics.some((topic) => session.subscribedTopics.has(topic));
    }
    if (!hasTopics || topics === undefined) return true;
    if (session.subscribedTopics.size === 0) return true;
    return topics.some((topic) => session.subscribedTopics.has(topic));
  }

  /** Send a server envelope to a specific socket. */
  sendTo(socket: WebSocket, payload: ServerEnvelope): void {
    if (socket.readyState !== socket.OPEN) return;
    socket.send(JSON.stringify(payload));
  }

  #onConnection(socket: WebSocket, request: IncomingMessage): void {
    const log = this.#logger.child({ remote: request.socket.remoteAddress });
    socket.once("message", (data) => {
      try {
        const text = data.toString();
        const envelope = EnvelopeSchema.parse(JSON.parse(text));
        if ("type" in envelope && envelope.type === "hello") {
          const result = handleHello({
            payload: envelope,
            ctx: {
              serverId: this.#identity.serverId,
              serverVersion: this.#serverVersion,
              providers: this.#providers,
              projectContext: this.#projectContext,
              ...(this.#daemonLabel ? { daemonLabel: this.#daemonLabel } : {}),
              logger: log,
            },
            ...(this.#authToken ? { authToken: this.#authToken } : {}),
          });
          if (!result.ok || !result.reply) {
            const message = result.error ?? "Handshake failed";
            this.sendTo(socket, { type: "error", code: "unauthorized", message });
            socket.close(WS_CLOSE_POLICY_VIOLATION, message);
            return;
          }
          const ack = result.reply as unknown as HelloAckMessage;
          socket.send(JSON.stringify(ack));
          const session: SessionRecord = {
            clientId: result.hello?.clientId ?? "unknown",
            clientType: result.hello?.clientType ?? "cli",
            socket,
            connectedAt: Date.now(),
            subscribedTopics: new Set(),
            capabilities: ClientCapabilitiesSchema.parse(result.hello?.capabilities ?? {}),
          };
          this.#sessions.set(socket, session);
          log.info(
            {
              clientId: session.clientId,
              clientType: session.clientType,
              coordinationEvents: session.capabilities.coordinationEvents,
              topicSubscriptions: session.capabilities.topicSubscriptions,
            },
            "session opened",
          );
          this.#wireSession(socket, session);
          return;
        }
        socket.close(WS_CLOSE_POLICY_VIOLATION, "hello required first");
      } catch (err) {
        log.warn({ err }, "handshake parse failure");
        socket.close(WS_CLOSE_POLICY_VIOLATION, "Invalid hello frame");
      }
    });
    socket.on("close", () => {
      this.#sessions.delete(socket);
    });
  }

  #wireSession(socket: WebSocket, session: SessionRecord): void {
    socket.on("message", (data) => {
      try {
        const envelope = EnvelopeSchema.parse(JSON.parse(data.toString()));
        if ("cmd" in envelope) {
          const cmd = ClientCommandSchema.parse(envelope.cmd);
          if (cmd.type === "subscribe") {
            for (const topic of cmd.topics) session.subscribedTopics.add(topic);
          } else if (cmd.type === "unsubscribe") {
            for (const topic of cmd.topics) session.subscribedTopics.delete(topic);
          } else if (cmd.type === "ping") {
            socket.send(JSON.stringify({ event: { kind: "pong", ts: Date.now() } }));
            return;
          }
          this.#onCommand?.(cmd, session);
          return;
        }
        // The `kind` discriminator marks a frame the daemon owns, so a
        // client-sent `rpc_response` never reaches the RPC path.
        if ("rpc" in envelope && !("kind" in envelope) && this.#onRpc) {
          void this.#onRpc(envelope, session)
            .then((response) => this.sendTo(socket, response))
            .catch((err: unknown) => {
              this.#logger.warn({ err, rpc: envelope.rpc }, "rpc handler failed");
            });
          return;
        }
        // Server events flow outbound via broadcast(). `hello`/`hello_ack` are
        // handshake-only and are caught at the connection boundary above.
      } catch (err) {
        this.#logger.warn({ err, sessionId: session.clientId }, "bad envelope");
      }
    });
  }
}
