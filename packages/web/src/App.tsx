import { useCallback, useEffect, useRef, useState } from "react";
import { WorkbenchNav, SearchDialog, type Page } from "./components/workbench-nav.js";
import { SessionLibrary } from "./components/session-library.js";
import { archivable, useSessionLibrary } from "./state/session-library.js";
import { Activities, useActivityReads } from "./components/activities.js";
import { ScheduledTasks, useScheduledTasks } from "./components/scheduled-tasks.js";
import { EditorMenu } from "./components/editor-menu.js";
import { TerminalDrawer } from "./components/terminal-drawer.js";
import { providerBrand } from "@echohello/client";
import type { SessionState } from "@echohello/protocol";
import { ProviderMark } from "./components/provider-coins.js";
import { MediaReader } from "./components/media-reply.js";
import { AgentTranscript } from "./components/AgentTranscript.js";
import { AppConnection } from "./components/mcp-app.js";
import { Composer } from "./components/Composer.js";
import { ConnectionBanner } from "./components/ConnectionBanner.js";
import { WorkspaceSidebar } from "./components/WorkspaceSidebar.js";
import { InspectionPane } from "./components/inspection-pane.js";
import { Button } from "./components/button.js";
import { EmptyState } from "./components/empty-state.js";
import { FoldIcon } from "./components/fold-icon.js";
import { Modal } from "./components/modal.js";
import { TextField } from "./components/text-field.js";
import { canSend, workspaceLabel } from "./state/workbench.js";
import { useWorkbench } from "./state/use-workbench.js";

const DOCKED_PANELS = "(min-width: 1040px)";

function initialTheme(): "dark" | "light" {
  try {
    return localStorage.getItem("supaplane:theme") === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

export function App() {
  const workbench = useWorkbench();
  const {
    state,
    connection,
    operation,
    stoppingSessionId,
    readMedia,
    dispatch,
    decideVisual,
    send,
    stop,
    openWorkspace,
    startSession,
    steerWorker,
    interruptWorker,
    stopWorker,
    requestReview,
    retryProjects,
    reconnect,
    appStatus,
    callApp,
  } = workbench;
  const [page, setPage] = useState<Page>("home");
  const home = page === "home";
  const [searchOpen, setSearchOpen] = useState(false);
  const [terminals, setTerminals] = useState(new Map<string, "hidden" | "open" | "maximized">());
  const [focused, setFocused] = useState(false);
  const library = useSessionLibrary(workbench);
  const visibleWorkbench = { ...workbench, state: { ...state, sessions: library.visible } };
  const reads = useActivityReads(visibleWorkbench, library);
  const tasks = useScheduledTasks(workbench);
  const [theme, setTheme] = useState(initialTheme);
  const [dockedPanels, setDockedPanels] = useState(() => window.matchMedia(DOCKED_PANELS).matches);
  const [navigationOpen, setNavigationOpen] = useState(dockedPanels);
  const [inspectionOpen, setInspectionOpen] = useState(dockedPanels);
  const [dialog, setDialog] = useState<"connection" | "workspace" | "session" | null>(null);
  const [endpoint, setEndpoint] = useState("");
  const [directory, setDirectory] = useState("");
  const [provider, setProvider] = useState("");
  const [fieldError, setFieldError] = useState("");
  const navigationTrigger = useRef<HTMLButtonElement>(null);
  const inspectionTrigger = useRef<HTMLButtonElement>(null);
  const conversationRef = useRef<HTMLElement>(null);
  const drawerOpen = home && !dockedPanels && (navigationOpen || inspectionOpen);
  const workspace =
    state.workspaces.find((value) => value.workspaceId === state.selectedWorkspaceId) ?? null;
  const session =
    library.visible.find((value) => value.sessionId === state.selectedSessionId) ?? null;
  const activeProjectId = session?.projectId ?? workspace?.projectId ?? null;
  const project =
    (activeProjectId
      ? state.projects.find((value) => value.projectId === activeProjectId)
      : undefined) ?? null;
  const fleetSessions = activeProjectId
    ? library.visible
        .filter(
          (value) =>
            value.projectId === activeProjectId &&
            (value.role === "coordinator" || value.role === "worker" || value.role === "reviewer"),
        )
        .sort((left, right) => {
          const rank = (role: SessionState["role"]) =>
            role === "coordinator" ? 0 : role === "worker" ? 1 : 2;
          return rank(left.role) - rank(right.role) || right.updatedAt - left.updatedAt;
        })
    : [];
  const terminal = workspace ? terminals.get(workspace.cwd) : undefined;
  const terminalMax = terminal === "maximized";
  const terminalVisible = terminalMax || terminal === "open";
  const setTerminal = useCallback(
    (mode: "hidden" | "open" | "maximized" | "closed") => {
      if (!workspace) return;
      setTerminals((previous) => {
        const next = new Map(previous);
        if (mode === "closed") next.delete(workspace.cwd);
        else next.set(workspace.cwd, mode);
        return next;
      });
    },
    [workspace],
  );
  const showNavigation = home && navigationOpen && !focused && !terminalMax;
  const showInspection = home && inspectionOpen && !focused && !terminalMax;
  const connected = state.connection === "connected";
  const ready = connected && state.synchronised && !operation;
  const workspaceName = workspace ? workspaceLabel(workspace) : "Workspaces";
  const approval = session?.pendingPermission;
  const sessionName = session ? (session.title ?? `${session.providerId} session`) : null;
  const workspaceSessions = library.visible.filter(
    (value) => value.workspaceId === workspace?.workspaceId,
  );
  const fallbackSessionId = workspaceSessions[0]?.sessionId;
  useEffect(() => {
    // An archive update can also arrive from another renderer.
    if (home && !session && fallbackSessionId && state.synchronised) {
      dispatch({ type: "select-session", sessionId: fallbackSessionId });
    }
  }, [dispatch, fallbackSessionId, home, session, state.synchronised]);
  const desktop = window.supaplaneDesktop;
  function navigate(to: Page) {
    setPage(to);
    if (!dockedPanels) {
      setNavigationOpen(false);
      setInspectionOpen(false);
    }
    if (to === "home") {
      setFocused(false);
      if (terminalMax) setTerminal("open");
    }
  }
  function select(type: "workspace" | "session", id: string) {
    setSearchOpen(false);
    navigate("home");
    if (type === "workspace") dispatch({ type: "select-workspace", workspaceId: id });
    else dispatch({ type: "select-session", sessionId: id });
  }
  function toggleTerminal() {
    setFocused(false);
    if (!dockedPanels) {
      setInspectionOpen(false);
      setNavigationOpen(false);
    }
    setTerminal(terminalVisible && !focused ? "hidden" : "open");
  }
  useEffect(() => {
    function shortcuts(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || document.querySelector("dialog[open]")) return;
      if (
        (e.metaKey || e.ctrlKey) &&
        !e.altKey &&
        !e.shiftKey &&
        ["f", "k"].includes(e.key.toLowerCase())
      ) {
        e.preventDefault();
        setSearchOpen(true);
      }
    }
    window.addEventListener("keydown", shortcuts);
    return () => window.removeEventListener("keydown", shortcuts);
  }, []);
  const connectionLabel =
    state.loading && connected
      ? "Synchronising"
      : connected
        ? state.synchronised
          ? "Connected"
          : "Refresh needed"
        : state.connection === "connecting"
          ? "Connecting"
          : state.connection === "reconnecting"
            ? "Reconnecting"
            : "Offline";

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    try {
      localStorage.setItem("supaplane:theme", theme);
    } catch {
      /* The selected theme still applies without device storage. */
    }
  }, [theme]);

  const windowTitle = session
    ? `${session.title ?? session.providerId} - ${workspace ? workspaceLabel(workspace) : "Supaplane"}`
    : "Supaplane";
  const sessionTabId = session?.sessionId;
  useEffect(() => {
    document.title = windowTitle;
    void desktop?.setWindowTitle(windowTitle).catch(() => {});
    if (sessionTabId) {
      document
        .getElementById(`session-tab-${sessionTabId}`)
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [windowTitle, desktop, sessionTabId]);

  useEffect(() => {
    const media = window.matchMedia(DOCKED_PANELS);
    const onResize = () => {
      setDockedPanels(media.matches);
      setFocused(false);
      setNavigationOpen(media.matches);
      setInspectionOpen(false);
    };
    media.addEventListener("change", onResize);
    return () => media.removeEventListener("change", onResize);
  }, []);

  useEffect(() => {
    const onEscape = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        !home ||
        dialog ||
        searchOpen ||
        document.querySelector("dialog[open]")
      )
        return;
      if (terminalMax) setTerminal("open");
      else if (focused) setFocused(false);
      else if (!drawerOpen) return;
      else if (inspectionOpen) {
        setInspectionOpen(false);
        inspectionTrigger.current?.focus();
      } else if (navigationOpen) {
        setNavigationOpen(false);
        navigationTrigger.current?.focus();
      }
    };
    window.addEventListener("keydown", onEscape);
    return () => window.removeEventListener("keydown", onEscape);
  }, [
    dialog,
    navigationOpen,
    inspectionOpen,
    drawerOpen,
    focused,
    home,
    searchOpen,
    terminalMax,
    setTerminal,
  ]);

  function settings() {
    setEndpoint(connection?.endpoint ?? "");
    setFieldError("");
    setDialog("connection");
  }
  async function chooseWorkspace() {
    navigate("home");
    setFieldError("");
    if (desktop) {
      try {
        const selected = await desktop.selectDirectory();
        if (selected) openWorkspace(selected);
      } catch (error) {
        dispatch({
          type: "error",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    } else setDialog("workspace");
  }
  function newSession() {
    setProvider(state.hello?.capabilities.providers[0] ?? "");
    setFieldError("");
    setDialog("session");
  }
  function dismissDrawer() {
    if (dockedPanels) return;
    setNavigationOpen(false);
    requestAnimationFrame(() => conversationRef.current?.focus());
  }
  function focusComposer() {
    document.querySelector<HTMLTextAreaElement>(".composer-box textarea")?.focus();
  }

  const layout = (
    <div className={`app-shell ${desktop ? `native-shell platform-${desktop.platform}` : ""}`}>
      {home && (
        <a className="skip-link" href="#conversation">
          Skip to conversation
        </a>
      )}
      <header className="app-titlebar">
        <div className="titlebar-controls">
          {home && (
            <button
              type="button"
              ref={navigationTrigger}
              className="icon-button panel-toggle"
              aria-label={showNavigation ? "Hide navigation" : "Show navigation"}
              title={showNavigation ? "Hide navigation" : "Show navigation"}
              aria-expanded={showNavigation}
              aria-controls="workspace-navigation"
              onClick={() => {
                if (!dockedPanels) setInspectionOpen(false);
                setFocused(false);
                if (terminalMax) setTerminal("open");
                setNavigationOpen(!showNavigation);
              }}
            >
              <FoldIcon name="panel" />
            </button>
          )}
          {home && desktop && workspace && (
            <button
              type="button"
              className="icon-button panel-toggle"
              title="Toggle terminal"
              aria-label="Toggle terminal"
              aria-pressed={terminalVisible && !focused}
              onClick={toggleTerminal}
            >
              <FoldIcon name="bottom" />
            </button>
          )}
        </div>
        <button
          type="button"
          className="global-search"
          onClick={() => setSearchOpen(true)}
          aria-label="Search workspaces, runs and threads"
          aria-keyshortcuts="Meta+k Meta+f Control+k Control+f"
        >
          <FoldIcon name="search" />
          <span>Search workspaces, runs and threads</span>
          <kbd>⌘ F</kbd>
          <kbd>⌘ K</kbd>
        </button>
        <div className="titlebar-actions">
          {home && desktop && workspace ? (
            <EditorMenu cwd={workspace.cwd} />
          ) : (
            <button
              type="button"
              className="titlebar-connection"
              onClick={settings}
              aria-label={`Connection settings, ${connectionLabel}`}
              title="Connection settings"
            >
              <span
                className={`status-dot ${connected && state.synchronised ? "tone-connected" : "tone-waiting"}`}
              />
              <span role="status">
                {connected && state.synchronised && desktop ? "Local · " : ""}
                {connectionLabel}
              </span>
            </button>
          )}
          {home && dockedPanels && (
            <button
              type="button"
              className="icon-button panel-toggle"
              aria-pressed={focused}
              title={focused ? "Restore panels" : "Maximize panel"}
              aria-label={focused ? "Restore panels" : "Maximize panel"}
              onClick={() => {
                if (terminalMax) setTerminal("open");
                setFocused(!focused);
              }}
            >
              <FoldIcon name="maximize" />
            </button>
          )}
          {home && (
            <button
              type="button"
              ref={inspectionTrigger}
              className="icon-button panel-toggle inspector-toggle"
              aria-label={showInspection ? "Hide inspector" : "Show inspector"}
              title={showInspection ? "Hide inspector" : "Show inspector"}
              aria-expanded={showInspection}
              aria-controls="workspace-inspection"
              onClick={() => {
                if (!dockedPanels) setNavigationOpen(false);
                setFocused(false);
                if (terminalMax) setTerminal("open");
                setInspectionOpen(!showInspection);
              }}
            >
              <FoldIcon name="inspection" />
            </button>
          )}
        </div>
      </header>
      <ConnectionBanner phase={state.connection} onSettings={settings} />
      {state.projectError && (
        <div className="action-error" role="alert">
          <span>Could not load projects: {state.projectError}</span>
          <div className="action-error-actions">
            <button type="button" className="text-button" onClick={() => void retryProjects()}>
              Retry
            </button>
            <button
              type="button"
              className="text-button"
              onClick={() => dispatch({ type: "projects-failed", message: null })}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}
      {state.error && (
        <div className="action-error" role="alert">
          <span>{state.error}</span>
          <button
            type="button"
            className="text-button"
            onClick={() => dispatch({ type: "error", message: null })}
          >
            Dismiss
          </button>
        </div>
      )}
      <div className="workbench-layout">
        <WorkbenchNav
          state={state}
          page={page}
          ready={ready}
          unread={reads.unreadCount}
          navigate={navigate}
          select={(id) => select("workspace", id)}
          add={() => void chooseWorkspace()}
          settings={settings}
        />
        {page === "activities" && (
          <Activities workbench={workbench} reads={reads} onOpenRun={() => navigate("home")} />
        )}
        {page === "tasks" && <ScheduledTasks workbench={visibleWorkbench} tasks={tasks} />}
        {(page === "stats" || page === "archive") && (
          <SessionLibrary
            state={state}
            archived={library.archived}
            stats={page === "stats"}
            restore={async (item) => {
              if (await library.change(item, false)) select("session", item.sessionId);
              else
                dispatch({
                  type: "error",
                  message: "Could not restore this session. Check your connection and try again.",
                });
            }}
          />
        )}
        <div
          hidden={!home}
          className={`workbench-body ${showNavigation ? "show-navigation" : ""} ${showInspection ? "show-inspection" : ""} ${terminalMax ? "terminal-max" : ""}`}
        >
          {drawerOpen && (
            <button
              type="button"
              className="drawer-backdrop"
              aria-label="Close side panel"
              tabIndex={-1}
              onClick={() => {
                setNavigationOpen(false);
                setInspectionOpen(false);
                (inspectionOpen ? inspectionTrigger : navigationTrigger).current?.focus();
              }}
            />
          )}
          <div className="navigation-slot" id="workspace-navigation" hidden={!showNavigation}>
            <WorkspaceSidebar
              projects={state.projects}
              workspaces={state.workspaces}
              sessions={library.visible}
              selectedWorkspaceId={state.selectedWorkspaceId}
              selectedSessionId={state.selectedSessionId}
              connected={ready}
              onSelectWorkspace={(workspaceId) => {
                dispatch({ type: "select-workspace", workspaceId });
                dismissDrawer();
              }}
              onSelectSession={(sessionId) => {
                dispatch({ type: "select-session", sessionId });
                dismissDrawer();
              }}
              onOpenWorkspace={() => void chooseWorkspace()}
              onSettings={settings}
              theme={theme}
              onToggleTheme={() => setTheme((value) => (value === "dark" ? "light" : "dark"))}
            />
          </div>
          <main
            hidden={terminalMax}
            className="conversation-pane"
            id="conversation"
            ref={conversationRef}
            tabIndex={-1}
            inert={drawerOpen}
          >
            <header className="conversation-header">
              <div className="conversation-context">
                {session && (
                  <div className="conversation-location" title={workspace?.cwd}>
                    <FoldIcon name="work" />
                    <span>{workspaceName}</span>
                  </div>
                )}
                <h1 title={sessionName ?? workspace?.cwd}>{sessionName ?? workspaceName}</h1>
              </div>
              {workspace?.branch && (
                <span className="branch-label" title={workspace.branch}>
                  <FoldIcon name="branch" />
                  <span>{workspace.branch}</span>
                </span>
              )}
              {session && (
                <span className="session-status">
                  <span className={`status-dot tone-${session.status}`} />
                  {session.status}
                </span>
              )}
              {session && archivable(state, session) && (
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Archive session"
                  title="Archive session"
                  onClick={async () => {
                    if (!(await library.change(session, true))) {
                      dispatch({
                        type: "error",
                        message:
                          "Could not archive this session. Check your connection and try again.",
                      });
                      return;
                    }
                  }}
                >
                  <FoldIcon name="archive" />
                </button>
              )}
              {workspace && (
                <button
                  type="button"
                  className="new-session-button"
                  aria-label="Start a new session"
                  disabled={!ready || !state.hello?.capabilities.providers.length}
                  title="Start a new agent session"
                  onClick={newSession}
                >
                  <FoldIcon name="plus" />
                  <span>New session</span>
                </button>
              )}
            </header>
            {workspaceSessions.length > 0 && (
              <nav
                className="session-tabs"
                role="tablist"
                aria-label="Workspace sessions"
                onKeyDown={(event) => {
                  const target = event.target;
                  if (!(target instanceof HTMLElement) || target.getAttribute("role") !== "tab") {
                    return;
                  }
                  const current = workspaceSessions.findIndex(
                    (item) => `session-tab-${item.sessionId}` === target.id,
                  );
                  if (current === -1) return;
                  let next = current;
                  switch (event.key) {
                    case "ArrowRight":
                      next = (current + 1) % workspaceSessions.length;
                      break;
                    case "ArrowLeft":
                      next = (current - 1 + workspaceSessions.length) % workspaceSessions.length;
                      break;
                    case "Home":
                      next = 0;
                      break;
                    case "End":
                      next = workspaceSessions.length - 1;
                      break;
                    default:
                      return;
                  }
                  event.preventDefault();
                  const selected = workspaceSessions[next];
                  if (selected) {
                    dispatch({ type: "select-session", sessionId: selected.sessionId });
                    document.getElementById(`session-tab-${selected.sessionId}`)?.focus();
                  }
                }}
              >
                {workspaceSessions.map((item, index) => (
                  <button
                    type="button"
                    className={item.sessionId === session?.sessionId ? "active-tab" : ""}
                    role="tab"
                    id={`session-tab-${item.sessionId}`}
                    aria-selected={item.sessionId === session?.sessionId}
                    aria-controls="session-conversation"
                    tabIndex={
                      item.sessionId === session?.sessionId || (!session && index === 0) ? 0 : -1
                    }
                    key={item.sessionId}
                    onClick={() => dispatch({ type: "select-session", sessionId: item.sessionId })}
                  >
                    <FoldIcon name="agent" />
                    <span>{item.title ?? item.providerId}</span>
                  </button>
                ))}
              </nav>
            )}
            {state.loading && !workspace ? (
              <EmptyState title="Loading your workspaces" loading>
                <p>Fetching workspace and session state from your daemon.</p>
              </EmptyState>
            ) : !workspace ? (
              <EmptyState
                title={
                  state.workspaces.length
                    ? "Choose where to work"
                    : connected
                      ? "Open a workspace"
                      : "Connect to your computer"
                }
                action={
                  state.workspaces.length ? undefined : (
                    <Button
                      disabled={!ready}
                      onClick={() => void chooseWorkspace()}
                      loading={operation === "workspace"}
                    >
                      Open workspace
                    </Button>
                  )
                }
              >
                <p>
                  {state.workspaces.length
                    ? "Select a project or session from the workspace navigation."
                    : connected
                      ? "Choose a local directory to organise your agent sessions."
                      : "Connect to a running daemon to see your workspaces. Your saved drafts stay on this device."}
                </p>
                {!connected && (
                  <Button variant="secondary" onClick={settings}>
                    Connection settings
                  </Button>
                )}
                {state.workspaces.length > 0 && (
                  <div className="workspace-choices">
                    {state.workspaces.map((item) => (
                      <Button
                        key={item.workspaceId}
                        variant="secondary"
                        onClick={() =>
                          dispatch({ type: "select-workspace", workspaceId: item.workspaceId })
                        }
                      >
                        {workspaceLabel(item)}
                      </Button>
                    ))}
                  </div>
                )}
              </EmptyState>
            ) : session ? (
              <>
                {session.status === "error" && (
                  <div className="session-recovery" role="status">
                    <span>The run stopped. Your conversation and draft are still available.</span>
                    <button type="button" className="text-button" onClick={focusComposer}>
                      Review draft
                    </button>
                  </div>
                )}
                <MediaReader.Provider value={{ readMedia, sessionId: session.sessionId }}>
                  <AgentTranscript
                    entries={state.transcripts[session.sessionId] ?? []}
                    sessionId={session.sessionId}
                    status={session.status}
                  />
                </MediaReader.Provider>
              </>
            ) : (
              <EmptyState
                title={workspaceSessions.length ? "Choose a session" : "Start a session"}
                action={
                  <Button
                    disabled={!ready || !state.hello?.capabilities.providers.length}
                    loading={operation === "session"}
                    onClick={newSession}
                  >
                    Start a session
                  </Button>
                }
              >
                <p>Pick a session from the sidebar or start a new one in this workspace.</p>
                <p className="mono detail-path">{workspace.cwd}</p>
              </EmptyState>
            )}
            {approval &&
            typeof approval.payload === "object" &&
            approval.payload !== null &&
            "visualTool" in approval.payload ? (
              <section className="permission-card" aria-label="Visual permission">
                <strong>{approval.reason}</strong>
                <pre style={{ maxHeight: 140, overflow: "auto", whiteSpace: "pre-wrap" }}>
                  {JSON.stringify(approval.payload, null, 2)}
                </pre>
                <div className="permission-actions">
                  <Button
                    variant="secondary"
                    disabled={!ready}
                    onClick={() => decideVisual(approval.requestId, "deny")}
                  >
                    Deny
                  </Button>
                  <Button
                    disabled={!ready}
                    onClick={() => decideVisual(approval.requestId, "allow")}
                  >
                    Allow once
                  </Button>
                </div>
              </section>
            ) : (
              session && (
                <Composer
                  session={session}
                  draft={session ? (state.drafts[session.sessionId] ?? "") : ""}
                  connected={connected}
                  synchronised={state.synchronised}
                  stopping={!!session && stoppingSessionId === session.sessionId}
                  enabled={canSend(state) && !operation}
                  pending={session ? (state.pending[session.sessionId]?.phase ?? null) : null}
                  onChange={(value) => {
                    if (session) dispatch({ type: "draft", sessionId: session.sessionId, value });
                  }}
                  onSend={send}
                  onStop={stop}
                  onDismissUncertain={() => {
                    if (session)
                      dispatch({ type: "dismiss-uncertain", sessionId: session.sessionId });
                  }}
                />
              )
            )}
          </main>
          <div className="inspection-slot" id="workspace-inspection" hidden={!showInspection}>
            {showInspection && (
              <InspectionPane
                inspectChanges={workbench.inspectChanges}
                project={project}
                workspace={workspace}
                session={session}
                fleetSessions={fleetSessions}
                hello={state.hello}
                connected={connected}
                loading={state.loading || (connected && !state.synchronised)}
                onSelectSession={(sessionId) => dispatch({ type: "select-session", sessionId })}
                onSteerWorker={steerWorker}
                onInterruptWorker={interruptWorker}
                onRequestReview={requestReview}
                onStopWorker={stopWorker}
              />
            )}
          </div>
          {desktop &&
            [...terminals.keys()].map((cwd) => (
              <div
                key={cwd}
                className="terminal-slot"
                hidden={workspace?.cwd !== cwd || !terminalVisible || focused}
              >
                <TerminalDrawer
                  cwd={cwd}
                  open
                  onHide={() => setTerminal("hidden")}
                  maximized={terminalMax}
                  onMaximize={() => setTerminal(terminalMax ? "open" : "maximized")}
                  onClose={() => setTerminal("closed")}
                />
              </div>
            ))}
        </div>
      </div>
      {searchOpen && (
        <SearchDialog
          searchHistory={workbench.searchHistory}
          state={{ ...state, sessions: library.visible }}
          select={select}
          close={() => setSearchOpen(false)}
        />
      )}
      <div className="sr-only" role="status">
        <span>
          {operation === "workspace"
            ? "Opening workspace…"
            : operation === "session"
              ? "Starting agent session…"
              : session
                ? `${session.providerId} · ${session.status}`
                : ""}
        </span>
      </div>
      {dialog && (
        <Modal
          title={
            dialog === "connection"
              ? "Connection settings"
              : dialog === "workspace"
                ? "Open workspace"
                : "Start a session"
          }
          onClose={() => setDialog(null)}
        >
          <form
            className="setup-form"
            onSubmit={(event) => {
              event.preventDefault();
              try {
                if (dialog === "connection") reconnect(desktop ? undefined : endpoint);
                else if (dialog === "workspace") openWorkspace(directory);
                else if (workspace) startSession(workspace.workspaceId, provider);
                setDialog(null);
              } catch (error) {
                setFieldError(error instanceof Error ? error.message : String(error));
              }
            }}
          >
            {dialog === "connection" ? (
              <>
                <TextField
                  label="Daemon endpoint"
                  value={endpoint}
                  disabled={!!desktop}
                  error={fieldError}
                  hint={
                    desktop
                      ? "The desktop app connects to the local daemon."
                      : "Use a daemon on your trusted local network. Start the daemon before connecting."
                  }
                  onChange={(event) => setEndpoint(event.target.value)}
                />
                <p className="muted">
                  Reconnect refreshes workspace and session state. It never resends agent work.
                </p>
                <Button
                  variant="secondary"
                  onClick={() => setTheme((value) => (value === "dark" ? "light" : "dark"))}
                >
                  {theme === "dark" ? "Light theme" : "Dark theme"}
                </Button>
              </>
            ) : dialog === "workspace" ? (
              <TextField
                label="Directory on the daemon’s computer"
                value={directory}
                error={fieldError}
                placeholder="/Users/you/code/project"
                hint="Use an existing local directory. This opens the workspace without changing its files."
                onChange={(event) => setDirectory(event.target.value)}
              />
            ) : (
              <>
                <fieldset className="provider-options">
                  <legend>Agent provider</legend>
                  {state.hello?.capabilities.providers.map((id) => (
                    <label key={id}>
                      <ProviderMark id={id} />
                      {providerBrand(id).label}
                      <input
                        type="radio"
                        name="provider"
                        value={id}
                        checked={provider === id}
                        onChange={() => setProvider(id)}
                      />
                    </label>
                  ))}
                </fieldset>
                <p className="muted">
                  The provider uses its existing CLI configuration and credentials on your computer.
                  Model and mode changes are not available here yet.
                </p>
                {fieldError && (
                  <p className="field-error" role="alert">
                    {fieldError}
                  </p>
                )}
              </>
            )}
            <div className="modal-actions">
              <Button variant="secondary" onClick={() => setDialog(null)}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={
                  dialog !== "connection" &&
                  (!ready || (dialog === "workspace" ? !directory.trim() : !provider))
                }
              >
                {dialog === "connection"
                  ? "Reconnect"
                  : dialog === "workspace"
                    ? "Open workspace"
                    : "Start session"}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
  return (
    <AppConnection.Provider
      value={
        session
          ? {
              appStatus,
              callApp,
              sessionId: session.sessionId,
              ready: connected && state.synchronised,
            }
          : null
      }
    >
      {layout}
    </AppConnection.Provider>
  );
}
