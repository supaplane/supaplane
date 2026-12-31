import express, { type Express } from "express";
import { ZodError } from "zod";
import type { Logger } from "pino";
import { SUPAPLANE_PROTOCOL_VERSION, SupaplaneError } from "@echohello/protocol";

import type { CoordinationService } from "./server/coordination-service.js";

const MS_PER_SECOND = 1000;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const HTTP_INTERNAL_SERVER_ERROR = 500;

export interface CreateHttpAppOptions {
  logger: Logger;
  serverVersion: string;
  serverId: string;
  startedAt: number;
  webRoot?: string;
  coordination?: CoordinationService;
}

/**
 * Build the HTTP app: health, version, server info. The WebSocket upgrade
 * endpoint is wired separately by SupaplaneWebsocketServer on the same server.
 */
export function createHttpApp(options: CreateHttpAppOptions): Express {
  const app = express();
  const log = options.logger.child({ module: "http" });
  app.disable("x-powered-by");

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", serverId: options.serverId, ts: Date.now() });
  });

  app.get("/api/version", (_req, res) => {
    res.json({
      serverVersion: options.serverVersion,
      protocolVersion: SUPAPLANE_PROTOCOL_VERSION,
    });
  });

  app.get("/api/server-info", (_req, res) => {
    res.json({
      serverId: options.serverId,
      serverVersion: options.serverVersion,
      protocolVersion: SUPAPLANE_PROTOCOL_VERSION,
      startedAt: options.startedAt,
      uptimeSeconds: Math.floor((Date.now() - options.startedAt) / MS_PER_SECOND),
      platform: process.platform,
      arch: process.arch,
    });
  });

  if (options.coordination) {
    const coordination = options.coordination;
    app.use("/api/coordination", express.json({ limit: "256kb" }));

    app.post("/api/coordination/rpc", async (req, res) => {
      const token = extractBearerToken(req.headers.authorization);
      if (token === undefined) {
        res
          .status(HTTP_UNAUTHORIZED)
          .json({ ok: false, error: { code: "unauthorized", message: "Missing bearer token" } });
        return;
      }
      const body =
        typeof req.body === "object" && req.body !== null
          ? (req.body as Record<string, unknown>)
          : {};
      const rpc = typeof body.rpc === "string" ? body.rpc : "";
      if (rpc.length === 0) {
        res
          .status(HTTP_BAD_REQUEST)
          .json({ ok: false, error: { code: "bad_request", message: "Missing rpc name" } });
        return;
      }
      try {
        const result = await coordination.handleAuthorizedRpc(token, rpc, body.args);
        res.json({ ok: true, result });
      } catch (err) {
        const status = httpStatusForError(err);
        const code =
          err instanceof SupaplaneError
            ? err.code
            : err instanceof ZodError
              ? "bad_request"
              : "internal";
        const message = err instanceof Error ? err.message : String(err);
        res.status(status).json({ ok: false, error: { code, message } });
      }
    });

    app.post("/api/coordination/mcp", async (req, res) => {
      const token = extractBearerToken(req.headers.authorization);
      if (token === undefined) {
        res.status(HTTP_UNAUTHORIZED).json({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32001, message: "Missing bearer token" },
        });
        return;
      }
      try {
        const response = await coordination.handleAuthorizedMcp(token, req.body);
        res.json(response);
      } catch (err) {
        const status = httpStatusForError(err);
        const message = err instanceof Error ? err.message : String(err);
        res.status(status).json({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32001, message },
        });
      }
    });
  }

  if (options.webRoot) {
    app.use(express.static(options.webRoot));
  }

  app.use(
    (err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      log.error({ err }, "unhandled http error");
      res
        .status(HTTP_INTERNAL_SERVER_ERROR)
        .json({ error: { code: "internal", message: err.message } });
    },
  );

  return app;
}

function extractBearerToken(header: string | undefined): string | undefined {
  if (header === undefined) return undefined;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match?.[1];
}

function httpStatusForError(err: unknown): number {
  if (err instanceof ZodError) return HTTP_BAD_REQUEST;
  if (!(err instanceof SupaplaneError)) return HTTP_INTERNAL_SERVER_ERROR;
  switch (err.code) {
    case "bad_request":
      return HTTP_BAD_REQUEST;
    case "unauthorized":
      return HTTP_UNAUTHORIZED;
    case "forbidden":
      return HTTP_FORBIDDEN;
    case "not_found":
      return HTTP_NOT_FOUND;
    case "conflict":
      return HTTP_CONFLICT;
    default:
      return HTTP_INTERNAL_SERVER_ERROR;
  }
}
