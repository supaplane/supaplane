import { realpath } from "node:fs/promises";
import { isAbsolute, normalize, relative } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";

import { SupaplaneClient } from "../client/src/index.js";
import {
  SessionStateSchema,
  WorkspaceStateSchema,
  type SessionState,
  type WorkspaceState,
} from "../protocol/src/messages.js";
import { workspaceLabel } from "../web/src/state/workbench.js";
import { startReview, type ReviewFile } from "./review.js";

class SessionBridgeError extends Error {}

const SESSION_ID_SUFFIX_LENGTH = 6;
const DAEMON_TIMEOUT_MS = 5000;
const SESSION_START_TIMEOUT_MS = 12000;

const emit = (event: object): void => {
  process.stdout.write(`${JSON.stringify(event)}\n`);
};
const reportError = (error: unknown): void => {
  emit({ type: "error", message: error instanceof Error ? error.message : String(error) });
};

async function run(): Promise<void> {
  const { values, positionals } = parseArgs({
    options: { fixture: { type: "boolean" }, endpoint: { type: "string" } },
    allowPositionals: true,
  });
  const [path, requestedProvider] = positionals;
  if (!values.fixture && (!path || !requestedProvider || positionals.length !== 2)) {
    throw new SessionBridgeError("Specify a workspace path and provider, or pass --fixture");
  }
  const configuredEndpoint = values.endpoint ?? "ws://127.0.0.1:17687";
  const url = new URL(configuredEndpoint);
  if (url.protocol !== "ws:" || url.hostname !== "127.0.0.1" || url.username || url.password) {
    throw new SessionBridgeError("Use a loopback daemon endpoint such as ws://127.0.0.1:17687");
  }
  const fixture = values.fixture ? await (await import("./fixture.js")).startFixture() : undefined;
  try {
    const cwd = fixture?.cwd ?? (await realpath(path ?? "."));
    const provider = fixture?.provider ?? requestedProvider ?? "";
    await connect(fixture?.endpoint ?? configuredEndpoint, cwd, provider, fixture?.authToken);
  } finally {
    await fixture?.stop();
  }
}

async function connect(
  endpoint: string,
  cwd: string,
  provider: string,
  fixtureToken?: string,
): Promise<void> {
  const authToken = fixtureToken ?? process.env.SUPAPLANE_AUTH_TOKEN;
  const client = new SupaplaneClient({
    endpoint,
    clientId: crypto.randomUUID(),
    clientType: "desktop",
    reconnect: false,
    ...(authToken ? { authToken } : {}),
  });
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const workspaces = new Map<string, WorkspaceState>();
  const sessions = new Map<string, SessionState>();
  const diffs = new Map<string, { id: string; path: string; files: Map<string, ReviewFile> }>();
  const awaitingSend = new Set<string>();
  let openingPath: string | undefined;
  let startingWorkspace: string | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let review: Awaited<ReturnType<typeof startReview>> | undefined;

  function finishOperation(): void {
    clearTimeout(timeout);
    openingPath = undefined;
    startingWorkspace = undefined;
  }
  function failOperation(message: string): void {
    finishOperation();
    reportError(new SessionBridgeError(message));
  }
  function publishWorkspace(workspace: WorkspaceState): void {
    const cached = workspaces.get(workspace.workspaceId);
    if (cached && cached.updatedAt > workspace.updatedAt) return;
    workspaces.set(workspace.workspaceId, workspace);
    emit({
      type: "workspace",
      id: workspace.workspaceId,
      label:
        fixtureToken && workspace.cwd === cwd ? "Fixture workspace" : workspaceLabel(workspace),
      branch: workspace.branch,
      cwd: workspace.cwd,
      repository: workspace.repoName,
      freshness: workspace.freshness,
    });
  }
  function publishSession(session: SessionState, selected: boolean): void {
    const cached = sessions.get(session.sessionId);
    if (
      cached &&
      (cached.updatedAt > session.updatedAt ||
        (cached.updatedAt === session.updatedAt &&
          cached.status === session.status &&
          cached.title === session.title))
    ) {
      return;
    }
    sessions.set(session.sessionId, session);
    emit({
      type: "session",
      id: session.sessionId,
      workspace_id: session.workspaceId,
      title:
        session.title ??
        `${session.providerId} ${session.sessionId.slice(-SESSION_ID_SUFFIX_LENGTH)}`,
      provider: session.providerId,
      status: session.status,
      model: session.modelId,
      mode: session.modeId,
      selected,
    });
  }
  function sessionEvent(sessionId: string, event: object): void {
    emit({ type: "session_event", session_id: sessionId, event });
  }
  function openWorkspace(path: string): void {
    openingPath = path;
    timeout = setTimeout(() => failOperation("Workspace did not open"), DAEMON_TIMEOUT_MS);
    client.sendCommand({ type: "workspace.open", cwd: path });
  }

  client.on("close", () => input.close());
  client.on("error", (error) => {
    if (!client.helloAck || openingPath || startingWorkspace) {
      failOperation(error.message);
    } else {
      for (const id of awaitingSend) sessionEvent(id, { type: "error", message: error.message });
      awaitingSend.clear();
      reportError(error);
    }
  });
  client.onWorkspaceState((workspace) => {
    publishWorkspace(workspace);
    if (workspace.cwd === openingPath) {
      finishOperation();
      emit({ type: "workspace_selected", id: workspace.workspaceId });
    }
  });
  client.onSessionState((session) => {
    const selected =
      session.workspaceId === startingWorkspace &&
      session.providerId === provider &&
      !sessions.has(session.sessionId);
    if (selected) finishOperation();
    if (session.status === "running" || session.status === "waiting") {
      awaitingSend.delete(session.sessionId);
    }
    publishSession(session, selected);
  });
  client.onAgentEvent((agent) => {
    const session = sessions.get(agent.sessionId);
    if (!session) return;
    switch (agent.type) {
      case "message.delta":
        if (!agent.reasoning) {
          sessionEvent(agent.sessionId, { type: "delta", id: agent.partId, text: agent.text });
        }
        break;
      case "message.final":
        sessionEvent(agent.sessionId, { type: "final", id: agent.partId, text: agent.text });
        break;
      case "tool.result": {
        const file = agent.output;
        if (
          typeof file === "object" &&
          file !== null &&
          "path" in file &&
          "before" in file &&
          "after" in file &&
          typeof file.path === "string" &&
          typeof file.before === "string" &&
          typeof file.after === "string" &&
          file.before !== file.after
        ) {
          const workspace = workspaces.get(session.workspaceId);
          const path = normalize(
            isAbsolute(file.path) && workspace ? relative(workspace.cwd, file.path) : file.path,
          ).replace(/^\/+|\/+$/g, "");
          if (!path || path === ".") break;
          const files = diffs.get(agent.sessionId)?.files ?? new Map<string, ReviewFile>();
          files.set(path, { path, before: file.before, after: file.after });
          diffs.set(agent.sessionId, { id: agent.toolCallId, path, files });
          sessionEvent(agent.sessionId, {
            type: "diff_available",
            id: agent.toolCallId,
            path,
          });
        }
        break;
      }
      case "error":
        sessionEvent(agent.sessionId, { type: "error", message: agent.message });
        break;
      case "tool.start":
      case "tool.progress":
      case "status":
      case "permission_request":
        break;
      default: {
        const unexpected: never = agent;
        return unexpected;
      }
    }
  });
  try {
    timeout = setTimeout(() => {
      reportError(new SessionBridgeError("Daemon connection timed out"));
      client.close();
    }, DAEMON_TIMEOUT_MS);
    const hello = await client.connect();
    clearTimeout(timeout);
    if (!fixtureToken && !hello.capabilities.providers.includes(provider)) {
      throw new SessionBridgeError(`Daemon does not advertise provider ${provider}`);
    }
    timeout = setTimeout(() => {
      reportError(new SessionBridgeError("Daemon did not return workspace and session lists"));
      client.close();
    }, DAEMON_TIMEOUT_MS);
    const [existingWorkspaces, existingSessions] = await Promise.all([
      client.rpc<undefined, { workspaces: unknown }>("workspace.list"),
      client.rpc<undefined, { sessions: unknown }>("session.list"),
    ]);
    clearTimeout(timeout);
    for (const workspace of WorkspaceStateSchema.array().parse(existingWorkspaces.workspaces)) {
      publishWorkspace(workspace);
    }
    for (const session of SessionStateSchema.array().parse(existingSessions.sessions)) {
      publishSession(session, false);
    }
    emit({ type: "ready", provider, server_id: hello.serverId });
    openWorkspace(cwd);

    for await (const line of input) {
      const request: unknown = JSON.parse(line);
      if (!request || typeof request !== "object" || !("type" in request)) continue;
      if (
        request.type === "open_workspace" &&
        "path" in request &&
        typeof request.path === "string" &&
        !openingPath &&
        !startingWorkspace
      ) {
        try {
          openWorkspace(await realpath(request.path));
        } catch (error) {
          finishOperation();
          reportError(error);
        }
      }
      if (
        request.type === "start_session" &&
        "workspace_id" in request &&
        typeof request.workspace_id === "string" &&
        workspaces.has(request.workspace_id) &&
        !openingPath &&
        !startingWorkspace
      ) {
        startingWorkspace = request.workspace_id;
        timeout = setTimeout(
          () => failOperation("Session did not start"),
          SESSION_START_TIMEOUT_MS,
        );
        client.sendCommand({
          type: "session.start",
          workspaceId: startingWorkspace,
          providerId: provider,
        });
      }
      if (request.type === "close_review") review?.clear();
      if (
        request.type === "open_review" &&
        "request" in request &&
        typeof request.request === "number" &&
        "session_id" in request &&
        typeof request.session_id === "string"
      ) {
        const reviewRequest = request.request;
        const id = request.session_id;
        const diff = diffs.get(id);
        if (!diff || !("id" in request) || request.id !== diff.id) {
          sessionEvent(id, {
            type: "review_error",
            request: reviewRequest,
            message: "The file change is no longer available",
          });
          continue;
        }
        try {
          review ??= await startReview();
          sessionEvent(id, {
            type: "review_page",
            request: reviewRequest,
            url: review.open(
              [...diff.files.values()],
              diff.path,
              "light" in request && request.light === true,
            ),
          });
        } catch (error) {
          sessionEvent(id, {
            type: "review_error",
            request: reviewRequest,
            message: error instanceof Error ? error.message : String(error),
          });
        }
      }
      if (
        request.type === "abort" &&
        "session_id" in request &&
        typeof request.session_id === "string" &&
        sessions.has(request.session_id)
      ) {
        client.sendCommand({ type: "session.abort", sessionId: request.session_id });
      }
      if (
        request.type === "prompt" &&
        "text" in request &&
        typeof request.text === "string" &&
        request.text.trim() &&
        "session_id" in request &&
        typeof request.session_id === "string"
      ) {
        const id = request.session_id;
        const session = sessions.get(id);
        if (
          !session ||
          awaitingSend.has(id) ||
          session.status === "running" ||
          session.status === "waiting"
        ) {
          continue;
        }
        awaitingSend.add(id);
        client.sendCommand({
          type: "session.send",
          sessionId: id,
          prompt: request.text,
          attachments: [],
        });
      }
    }
  } finally {
    review?.stop();
    clearTimeout(timeout);
    input.close();
    client.close();
  }
}

try {
  await run();
} catch (error) {
  reportError(error);
  process.exitCode = 1;
}
