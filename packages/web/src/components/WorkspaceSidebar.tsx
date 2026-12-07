import { useState } from "react";
import type { SessionState, WorkspaceState } from "@echohello/protocol";
import plane from "../assets/fold/5e3ef.png";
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
    const name = workspace.repoName ?? workspaceLabel(workspace);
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
        {workspaces.length === 0 && (
          <p className="sidebar-empty">
            {connected ? "No workspaces yet" : "Waiting for your daemon"}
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
                        <span className="plane-frame">
                          <img src={plane} alt="" width="20" height="16" />
                        </span>
                        <span className="workspace-copy">
                          <span className="workspace-title">
                            {workspace.summary ?? workspace.branch ?? workspaceLabel(workspace)}
                          </span>
                          <span className="workspace-meta">
                            {workspace.branch ?? "Local directory"}
                            <span>·</span>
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
                            <small>{session.status}</small>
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
