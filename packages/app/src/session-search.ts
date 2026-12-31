import type { SessionState, WorkspaceState } from "@echohello/protocol";

export interface SessionRow {
  workspace: WorkspaceState;
  session: SessionState | null;
}

function roleOrder(role: SessionState["role"]): number {
  switch (role) {
    case "coordinator":
      return 0;
    case "worker":
      return 1;
    case "reviewer":
      return 2;
    default:
      return 3;
  }
}

export function sessionRows(
  workspaces: ReadonlyMap<string, WorkspaceState>,
  sessions: ReadonlyMap<string, SessionState>,
  query: string,
): SessionRow[] {
  const byWorkspace = new Map<string, SessionState[]>();
  for (const session of sessions.values()) {
    const group = byWorkspace.get(session.workspaceId);
    if (group) group.push(session);
    else byWorkspace.set(session.workspaceId, [session]);
  }

  const pickPrimarySession = (workspace: WorkspaceState): SessionState | null => {
    const active = sessions.get(workspace.activeSessionId ?? "");
    if (active !== undefined) return active;
    const list = byWorkspace.get(workspace.workspaceId) ?? [];
    const coordinated = list.find(
      (s) => s.role === "coordinator" || s.role === "worker" || s.role === "reviewer",
    );
    return coordinated ?? null;
  };

  const hasCoordinatedSessions = [...sessions.values()].some(
    (s) => s.role === "coordinator" || s.role === "worker" || s.role === "reviewer",
  );

  const sorted = [...workspaces.values()].sort((left, right) => {
    if (hasCoordinatedSessions) {
      const leftProject = left.projectId ?? left.cwd;
      const rightProject = right.projectId ?? right.cwd;
      if (leftProject === rightProject) {
        const leftRole = roleOrder(pickPrimarySession(left)?.role);
        const rightRole = roleOrder(pickPrimarySession(right)?.role);
        if (leftRole !== rightRole) return leftRole - rightRole;
      }
    }
    return (
      Number(right.freshness === "active") - Number(left.freshness === "active") ||
      left.cwd.localeCompare(right.cwd)
    );
  });

  const trimmed = query.trim().toLowerCase();
  if (!trimmed) {
    return sorted.map((workspace) => ({
      workspace,
      session: pickPrimarySession(workspace),
    }));
  }

  const terms = trimmed.split(/\s+/u);
  const matches = (fields: (string | undefined)[]): boolean => {
    const text = fields.join(" ").toLowerCase();
    return terms.every((term) => text.includes(term));
  };

  return sorted.flatMap((workspace): SessionRow[] => {
    const fields = [workspace.repoName, workspace.cwd, workspace.branch];
    const available = byWorkspace.get(workspace.workspaceId) ?? [];
    if (!available.length) return matches(fields) ? [{ workspace, session: null }] : [];
    return available
      .filter((session) =>
        matches([
          ...fields,
          session.title,
          session.providerId,
          session.modelId,
          session.role,
          session.ownership?.branch,
          session.latestReport?.kind,
          session.latestReport?.summary,
        ]),
      )
      .sort(
        (left, right) =>
          roleOrder(left.role) - roleOrder(right.role) || right.updatedAt - left.updatedAt,
      )
      .map((session) => ({ workspace, session }));
  });
}
