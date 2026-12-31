import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import type { AgentEvent, ServerEvent, SessionState } from "@echohello/protocol";
import type { Logger } from "pino";

import { loadDaemonConfig, type DaemonConfig } from "./config.js";
import { loadOrCreateIdentity } from "./handshake.js";
import { createHttpApp } from "./http-app.js";
import { createLogger } from "./logger.js";
import { resolveSupaplaneHome, SUPAPLANE_VERSION } from "./paths.js";
import { AgentManager } from "./server/agent/agent-manager.js";
import { AppHost } from "./server/agent/app-host.js";
import { loadConfigOverlay, providerOverridesFromOverlay } from "./server/agent/config-overlay.js";
import { HandleStore } from "./server/agent/handle-store.js";
import { snapshotDirectoryTree } from "./server/agent/session-policy-gate.js";
import { buildProviders } from "./server/agent/provider-factory.js";
import { CommandDispatcher } from "./server/command-dispatcher.js";
import { CoordinationService, coordinationBaseUrl } from "./server/coordination-service.js";
import { ProjectContextStore } from "./server/project-context-store.js";
import { ProjectRegistry } from "./server/project-registry.js";
import { RpcRouter } from "./server/rpc-router.js";
import { SessionMetadataStore } from "./server/session-metadata.js";
import { SessionRecordStore } from "./server/session-record-store.js";
import { TaskScheduler } from "./server/task-scheduler.js";
import { TranscriptHistory } from "./server/transcript-history.js";
import { WorktreeService } from "./server/worktree-service.js";
import { SupaplaneWebsocketServer } from "./websocket-server.js";

export interface DaemonHandle {
  config: DaemonConfig;
  logger: Logger;
  supaplaneHome: string;
  stop: () => Promise<void>;
  httpServer: ReturnType<typeof createServer>;
  wsServer: SupaplaneWebsocketServer;
  agentManager: AgentManager;
  workspaces: ProjectRegistry;
  projects: ProjectRegistry;
  sessionStore: SessionRecordStore;
  worktreeService: WorktreeService;
  coordination: CoordinationService;
}

/**
 * Boot the Supaplane daemon. Resolves once the HTTP + WebSocket server is
 * listening. The returned `DaemonHandle.stop()` tears everything down cleanly.
 *
 * For a long-running daemon, call `await daemon.start()` and then keep the
 * process alive; for tests, call `daemon.stop()` in afterEach.
 */
export async function startDaemon(args?: {
  config?: Partial<DaemonConfig>;
  supaplaneHome?: string;
  /** Directory containing the built web renderer, when hosted by this daemon. */
  webRoot?: string;
}): Promise<DaemonHandle> {
  const env = process.env;
  const config: DaemonConfig = { ...loadDaemonConfig(env), ...args?.config };
  const supaplaneHome = args?.supaplaneHome ?? resolveSupaplaneHome(env);
  const logger = createLogger({
    level: config.logLevel,
    ...(config.logFile ? { filePath: config.logFile } : {}),
  });
  logger.info(
    { supaplaneHome, listenHost: config.listenHost, listenPort: config.listenPort },
    "starting daemon",
  );

  const identity = loadOrCreateIdentity(supaplaneHome);
  logger.info(
    { serverId: identity.serverId, fingerprint: identity.publicKeyFingerprint },
    "identity ready",
  );

  const handleStore = new HandleStore(supaplaneHome);
  const overlay = await loadConfigOverlay(supaplaneHome);
  const workspaces = new ProjectRegistry({ supaplaneHome, logger });
  const sessionStore = new SessionRecordStore(supaplaneHome);
  const worktreeService = new WorktreeService({ workspaces, supaplaneHome, logger });

  const agentManager = new AgentManager({
    handleStore,
    logger,
    apps: new AppHost(overlay.mcpApps),
    // Include HEAD so a restricted session cannot hide edits by committing them.
    readDirtyTree: async (cwd) => {
      const status = await worktreeService.statusPorcelain(cwd).catch(() => null);
      if (status !== null) {
        const head = await worktreeService.revParseHead(cwd).catch(() => "");
        return `${head.trim()}\n${status}`;
      }
      // Non-git coordinator cwd uses a bounded directory snapshot; a worktree
      // whose git state cannot be read fails closed (returns null).
      if (!existsSync(join(cwd, ".git"))) {
        try {
          return await snapshotDirectoryTree(cwd);
        } catch {
          return null;
        }
      }
      return null;
    },
  });
  for (const provider of buildProviders(providerOverridesFromOverlay(overlay), logger)) {
    agentManager.registerProvider(provider);
  }
  const metadata = new SessionMetadataStore(supaplaneHome);
  const contextStore = new ProjectContextStore({ supaplaneHome, logger });
  const local = ["127.0.0.1", "::1", "localhost"].includes(config.listenHost);
  const history =
    config.transcriptHistory && (local || config.daemonAuthToken?.trim())
      ? new TranscriptHistory(supaplaneHome)
      : undefined;
  if (history) agentManager.onPrompt = (id, prompt) => history.prompt(id, prompt);
  const tasks = new TaskScheduler(supaplaneHome, agentManager, workspaces);

  let wsServerRef: SupaplaneWebsocketServer | undefined;
  const broadcast = (event: ServerEvent, topics?: readonly string[]): void => {
    wsServerRef?.broadcast(event, topics);
  };

  const coordination = new CoordinationService({
    supaplaneHome,
    projects: workspaces,
    sessions: sessionStore,
    worktrees: worktreeService,
    agents: agentManager,
    contextStore,
    broadcast,
    logger,
  });
  await coordination.hydrate();

  const httpApp = createHttpApp({
    logger,
    serverVersion: SUPAPLANE_VERSION,
    serverId: identity.serverId,
    startedAt: Date.now(),
    coordination,
    ...(args?.webRoot ? { webRoot: args.webRoot } : {}),
  });

  const httpServer = createServer(httpApp);

  const wsServer = new SupaplaneWebsocketServer({
    httpServer,
    logger,
    identity,
    ...(config.daemonAuthToken ? { authToken: config.daemonAuthToken } : {}),
    serverVersion: SUPAPLANE_VERSION,
    providers: agentManager.providerIds(),
    projectContext: true,
  });
  wsServerRef = wsServer;

  agentManager.onAgentEvent = (event: AgentEvent): void => {
    const projectId = coordination.projectIdForSession(event.sessionId);
    wsServer.broadcast({ kind: "event", event }, [
      "events",
      `session:${event.sessionId}`,
      ...(projectId !== undefined ? [`project:${projectId}`] : []),
    ]);
    history?.observe(event);
  };
  agentManager.onSessionState = (session: SessionState): void => {
    tasks.observe(session);
    wsServer.broadcast({ kind: "session_state", session }, [
      "sessions",
      `session:${session.sessionId}`,
      `workspace:${session.workspaceId}`,
      ...(session.projectId !== undefined ? [`project:${session.projectId}`] : []),
    ]);
  };

  const dispatcher = new CommandDispatcher({
    workspaces,
    agents: agentManager,
    worktrees: worktreeService,
    broadcast,
    logger,
  });
  wsServer.setCommandHandler((cmd, session) =>
    dispatcher.handle(cmd, {
      clientId: session.clientId,
      sendError: (error) =>
        wsServer.sendTo(session.socket, {
          type: "error",
          code: error.code,
          message: error.message,
        }),
    }),
  );

  const rpcRouter = new RpcRouter({
    metadata,
    ...(history ? { history } : {}),
    ...(config.daemonAuthToken?.trim() ? { tasks } : {}),
    workspaces,
    agents: agentManager,
    worktrees: worktreeService,
    coordination,
    contextStore,
    broadcast,
    logger,
  });
  wsServer.setRpcHandler((req) => rpcRouter.handle(req));

  await new Promise<void>((resolve, reject): void => {
    const onError = (err: Error): void => {
      httpServer.off("listening", onListening);
      reject(err);
    };
    const onListening = (): void => {
      httpServer.off("error", onError);
      resolve();
    };
    httpServer.once("listening", onListening);
    httpServer.once("error", onError);
    httpServer.listen(config.listenPort, config.listenHost);
  });

  const addr = httpServer.address() as AddressInfo | null;
  const boundPort = addr?.port ?? config.listenPort;
  coordination.setBaseUrl(coordinationBaseUrl(config.listenHost, boundPort));

  logger.info({ url: `http://${config.listenHost}:${boundPort}` }, "daemon listening");
  if (config.daemonAuthToken?.trim()) {
    void tasks
      .restore()
      .catch((err: unknown) => logger.error({ err }, "scheduled session recovery failed"));
  }
  const timer = setInterval(() => tasks.tick(), 5000);
  timer.unref();

  return {
    config,
    logger,
    supaplaneHome,
    httpServer,
    wsServer,
    agentManager,
    workspaces,
    projects: workspaces,
    sessionStore,
    worktreeService,
    coordination,
    async stop(): Promise<void> {
      logger.info("stopping daemon");
      clearInterval(timer);
      tasks.stop();
      await coordination.dispose();
      await agentManager.disposeAll();
      history?.flush();
      wsServer.close();
      // Bun keeps sockets from terminated WebSocket upgrades open, so close() would wait forever.
      // Dropping them first makes Bun report ERR_SERVER_NOT_RUNNING, which means already closed.
      httpServer.closeAllConnections();
      await new Promise<void>((resolve, reject) => {
        httpServer.close((err) => {
          if (err && (err as NodeJS.ErrnoException).code !== "ERR_SERVER_NOT_RUNNING") {
            reject(err);
            return;
          }
          resolve();
        });
      });
    },
  };
}
