import { SessionRow } from "./provider-coins.js";
import { useEffect, useState } from "react";
import type { ProjectState, SessionState, WorkspaceState } from "@echohello/protocol";
import { workspaceLabel } from "../state/workbench.js";
import { FoldIcon } from "./fold-icon.js";

interface Props {
  projects?: ProjectState[];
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

interface SidebarProjectGroup {
  key: string;
  label: string;
  project?: ProjectState;
  workspaces: WorkspaceState[];
  coordinator: SessionState | null;
  fleet: SessionState[];
}

export function WorkspaceSidebar({
  projects = [],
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
  const [collapsedFleet, setCollapsedFleet] = useState<Set<string>>(new Set());

  const projectById = new Map(projects.map((project) => [project.projectId, project]));
  const groups = new Map<string, SidebarProjectGroup>();

  for (const workspace of workspaces) {
    const project = workspace.projectId ? projectById.get(workspace.projectId) : undefined;
    const key = workspace.projectId ?? `repo:${workspace.repoName ?? "Local folders"}`;
    const label = project?.name ?? workspace.repoName ?? "Local folders";
    const existing = groups.get(key);
    if (existing) {
      existing.workspaces.push(workspace);
    } else {
      groups.set(key, {
        key,
        label,
        ...(project ? { project } : {}),
        workspaces: [workspace],
        coordinator: null,
        fleet: [],
      });
    }
  }

  for (const session of sessions) {
    const workspace = workspaces.find((ws) => ws.workspaceId === session.workspaceId);
    const projectId = session.projectId ?? workspace?.projectId;
    const key = projectId ?? `repo:${workspace?.repoName ?? "Local folders"}`;
    const group = groups.get(key);
    if (!group) continue;
    if (session.role === "coordinator") {
      group.coordinator = session;
    } else if (session.role === "worker" || session.role === "reviewer") {
      group.fleet.push(session);
    }
  }

  const selectedSession =
    sessions.find((session) => session.sessionId === selectedSessionId) ?? null;
  const selectedGroupKey = (() => {
    if (!selectedSession) return null;
    const workspace = workspaces.find((ws) => ws.workspaceId === selectedSession.workspaceId);
    const projectId = selectedSession.projectId ?? workspace?.projectId;
    if (projectId) return projectId;
    return `repo:${workspace?.repoName ?? "Local folders"}`;
  })();
  const selectedFleetGroupKey =
    selectedSession && (selectedSession.role === "worker" || selectedSession.role === "reviewer")
      ? selectedGroupKey
      : null;

  useEffect(() => {
    if (!selectedGroupKey) return;
    setCollapsed((previous) => {
      if (!previous.has(selectedGroupKey)) return previous;
      const next = new Set(previous);
      next.delete(selectedGroupKey);
      return next;
    });
  }, [selectedGroupKey]);

  useEffect(() => {
    if (!selectedFleetGroupKey) return;
    setCollapsedFleet((previous) => {
      if (!previous.has(selectedFleetGroupKey)) return previous;
      const next = new Set(previous);
      next.delete(selectedFleetGroupKey);
      return next;
    });
  }, [selectedFleetGroupKey]);

  const toggleKey = (set: Set<string>, key: string): Set<string> => {
    const next = new Set(set);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  };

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
        {[...groups.values()].map((group) => {
          const coordinatedSessionIds = new Set<string>([
            ...(group.coordinator ? [group.coordinator.sessionId] : []),
            ...group.fleet.map((item) => item.sessionId),
          ]);
          const coordinatedWorkspaceIds = new Set<string>(
            [
              ...(group.coordinator ? [group.coordinator.workspaceId] : []),
              ...group.fleet.map((item) => item.workspaceId),
            ].filter(
              (wsId) => workspaces.find((ws) => ws.workspaceId === wsId)?.managedByDaemon === true,
            ),
          );
          const standaloneWorkspaces = group.workspaces.filter(
            (workspace) => !coordinatedWorkspaceIds.has(workspace.workspaceId),
          );
          const fleetCollapsed = collapsedFleet.has(group.key);
          const groupKey = group.project?.projectId ?? group.key;
          const fleetPanelId = `fleet-${groupKey.replace(/[^A-Za-z0-9_-]/g, "-")}`;

          return (
            <section className="repository-group" key={groupKey}>
              <button
                type="button"
                className="repository-heading"
                aria-expanded={!collapsed.has(group.key)}
                onClick={() => setCollapsed((previous) => toggleKey(previous, group.key))}
              >
                <span>{group.label}</span>
                <FoldIcon name="chevron" />
              </button>
              {!collapsed.has(group.key) && (
                <>
                  {group.coordinator && (
                    <SessionRow
                      session={group.coordinator}
                      theme={theme}
                      selected={selectedSessionId === group.coordinator.sessionId}
                      onSelect={() => onSelectSession(group.coordinator!.sessionId)}
                    />
                  )}
                  {group.fleet.length > 0 && (
                    <div className="fleet-subgroup">
                      <button
                        type="button"
                        className="fleet-subgroup-toggle"
                        aria-expanded={!fleetCollapsed}
                        aria-controls={fleetPanelId}
                        onClick={() =>
                          setCollapsedFleet((previous) => toggleKey(previous, group.key))
                        }
                      >
                        <span>Workers &amp; reviews ({group.fleet.length})</span>
                        <FoldIcon name="chevron" />
                      </button>
                      {!fleetCollapsed && (
                        <div
                          id={fleetPanelId}
                          role="group"
                          aria-label={`Workers and reviews for ${group.label}`}
                        >
                          {group.fleet.map((child) => (
                            <SessionRow
                              key={child.sessionId}
                              session={child}
                              theme={theme}
                              nested
                              selected={selectedSessionId === child.sessionId}
                              onSelect={() => onSelectSession(child.sessionId)}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  {standaloneWorkspaces.map((workspace) => {
                    const workspaceSessions = sessions.filter(
                      (session) =>
                        session.workspaceId === workspace.workspaceId &&
                        !coordinatedSessionIds.has(session.sessionId),
                    );
                    const title =
                      workspace.summary ?? workspace.branch ?? workspaceLabel(workspace);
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
                            <SessionRow
                              key={session.sessionId}
                              session={session}
                              theme={theme}
                              selected={selectedSessionId === session.sessionId}
                              onSelect={() => onSelectSession(session.sessionId)}
                            />
                          ))}
                      </div>
                    );
                  })}
                </>
              )}
            </section>
          );
        })}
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
