import type { Server as HttpServer, IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import type { Logger } from "pino";
import {
  type ClientCommand,
  ClientCommandSchema,
  type ClientType,
  EnvelopeSchema,
  type HelloAckMessage,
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

  constructor(options: WebsocketServerOptions) {
    this.#logger = options.logger.child({ module: "ws-server" });
    this.#identity = options.identity;
    this.#authToken = options.authToken;
    this.#serverVersion = options.serverVersion;
    this.#daemonLabel = options.daemonLabel;
    this.#providers = options.providers ?? [];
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
   * Sessions with no explicit topic subscriptions (`subscribedTopics.size === 0`)
   * receive every event for backward compatibility. Sessions that have subscribed
   * to one or more topics only receive events matching at least one provided topic
   * (or `"*"`), while untagged events are always delivered.
   */
  broadcast(event: ServerEvent, topics?: readonly string[]): void {
    const payload = JSON.stringify({ event });
    const hasTopics = topics !== undefined && topics.length > 0;
    for (const [socket, session] of this.#sessions) {
      if (socket.readyState !== socket.OPEN) continue;
      if (hasTopics && session.subscribedTopics.size > 0 && !session.subscribedTopics.has("*")) {
        const matched = topics.some((topic) => session.subscribedTopics.has(topic));
        if (!matched) continue;
      }
      socket.send(payload);
    }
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
          };
          this.#sessions.set(socket, session);
          log.info(
            { clientId: session.clientId, clientType: session.clientType },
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
