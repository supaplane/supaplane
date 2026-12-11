import { useState } from "react";
import type { SessionState, WorkspaceState } from "@echohello/protocol";
import { workspaceLabel } from "../state/workbench.js";
import { FoldIcon } from "./fold-icon.js";

interface Props {
  workspaces: WorkspaceState[];
  sessions: SessionState[];
  selectedWorkspaceId: string | null;
  selectedSessionId: string | null;
  connected: boolean;
  onSelectWorkspace: (workspaceId: string | null) => void;
  onSelectSession: (sessionId: string) => void;
  onOpenWorkspace: () => void;
  onSettings: () => void;
  theme: "dark" | "light";
  onToggleTheme: () => void;
}

export function WorkspaceSidebar({
  workspaces,
  sessions,
  selectedWorkspaceId,
  selectedSessionId,
  connected,
  onSelectWorkspace,
  onSelectSession,
  onOpenWorkspace,
  onSettings,
  theme,
  onToggleTheme,
}: Props) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const groups = new Map<string, WorkspaceState[]>();
  for (const workspace of workspaces) {
    const name = workspace.repoName ?? "Local folders";
    groups.set(name, [...(groups.get(name) ?? []), workspace]);
  }
  return (
    <nav className="workspace-sidebar" aria-label="Projects and sessions">
      <button
        type="button"
        className={`sidebar-home ${selectedWorkspaceId === null ? "selected" : ""}`}
        aria-current={selectedWorkspaceId === null ? "page" : undefined}
        onClick={() => onSelectWorkspace(null)}
      >
        <FoldIcon name="home" />
        Home
      </button>
      <div className="workspace-groups">
        <h2 className="sidebar-heading">Workspaces</h2>
        {workspaces.length === 0 && (
          <p className="sidebar-empty">
            {connected ? "Your workspaces will appear here." : "Waiting for the daemon"}
          </p>
        )}
        {[...groups.entries()].map(([name, entries]) => (
          <section className="repository-group" key={name}>
            <button
              type="button"
              className="repository-heading"
              aria-expanded={!collapsed.has(name)}
              onClick={() =>
                setCollapsed((previous) => {
                  const next = new Set(previous);
                  if (next.has(name)) next.delete(name);
                  else next.add(name);
                  return next;
                })
              }
            >
              <span>{name}</span>
              <FoldIcon name="chevron" />
            </button>
            {!collapsed.has(name) && (
              <>
                {entries.map((workspace) => {
                  const workspaceSessions = sessions.filter(
                    (session) => session.workspaceId === workspace.workspaceId,
                  );
                  const title = workspace.summary ?? workspace.branch ?? workspaceLabel(workspace);
                  const showBranch = workspace.branch && title !== workspace.branch;
                  return (
                    <div key={workspace.workspaceId}>
                      <button
                        type="button"
                        className={`workspace-row ${selectedWorkspaceId === workspace.workspaceId ? "selected" : ""}`}
                        onClick={() => onSelectWorkspace(workspace.workspaceId)}
                        title={workspace.cwd}
                        aria-current={
                          selectedWorkspaceId === workspace.workspaceId ? "location" : undefined
                        }
                      >
                        <FoldIcon name={workspace.branch ? "branch" : "work"} />
                        <span className="workspace-copy">
                          <span className="workspace-title">{title}</span>
                          <span className="workspace-meta">
                            {showBranch && (
                              <span className="sidebar-branch">{workspace.branch}</span>
                            )}
                            {showBranch && <span aria-hidden="true">·</span>}
                            {workspaceSessions.length}{" "}
                            {workspaceSessions.length === 1 ? "session" : "sessions"}
                          </span>
                        </span>
                      </button>
                      {selectedWorkspaceId === workspace.workspaceId &&
                        workspaceSessions.map((session) => (
                          <button
                            type="button"
                            className={`session-row ${selectedSessionId === session.sessionId ? "selected" : ""}`}
                            key={session.sessionId}
                            onClick={() => onSelectSession(session.sessionId)}
                            title={session.title ?? `${session.providerId} session`}
                            aria-current={
                              selectedSessionId === session.sessionId ? "page" : undefined
                            }
                          >
                            <span className={`status-dot tone-${session.status}`} />
                            <span>{session.title ?? session.providerId}</span>
                            <small
                              className={
                                session.status === "idle" || session.status === "done"
                                  ? "sr-only"
                                  : undefined
                              }
                            >
                              {session.status}
                            </small>
                          </button>
                        ))}
                    </div>
                  );
                })}
              </>
            )}
          </section>
        ))}
      </div>
      <div className="sidebar-footer">
        <button
          type="button"
          className="sidebar-add"
          disabled={!connected}
          onClick={onOpenWorkspace}
        >
          <FoldIcon name="plus" />
          <span>Open workspace</span>
        </button>
        <button
          type="button"
          className="theme-toggle"
          aria-label={theme === "dark" ? "Light theme" : "Dark theme"}
          onClick={onToggleTheme}
        >
          {theme === "dark" ? "Light" : "Dark"}
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label="Connection settings"
          onClick={onSettings}
        >
          <FoldIcon name="settings" />
        </button>
      </div>
    </nav>
  );
}
