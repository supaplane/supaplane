import type { SessionState, WorkspaceState } from "@echohello/protocol";

export interface SessionRow {
  workspace: WorkspaceState;
  session: SessionState | null;
}

export function sessionRows(
  workspaces: ReadonlyMap<string, WorkspaceState>,
  sessions: ReadonlyMap<string, SessionState>,
  query: string,
): SessionRow[] {
  const sorted = [...workspaces.values()].sort(
    (left, right) =>
      Number(right.freshness === "active") - Number(left.freshness === "active") ||
      left.cwd.localeCompare(right.cwd),
  );
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) {
    return sorted.map((workspace) => ({
      workspace,
      session: sessions.get(workspace.activeSessionId ?? "") ?? null,
    }));
  }

  const terms = trimmed.split(/\s+/u);
  const matches = (fields: (string | undefined)[]): boolean => {
    const text = fields.join(" ").toLowerCase();
    return terms.every((term) => text.includes(term));
  };
  const byWorkspace = new Map<string, SessionState[]>();
  for (const session of sessions.values()) {
    const group = byWorkspace.get(session.workspaceId);
    if (group) group.push(session);
    else byWorkspace.set(session.workspaceId, [session]);
  }
  return sorted.flatMap((workspace): SessionRow[] => {
    const fields = [workspace.repoName, workspace.cwd, workspace.branch];
    const available = byWorkspace.get(workspace.workspaceId) ?? [];
    if (!available.length) return matches(fields) ? [{ workspace, session: null }] : [];
    return available
      .filter((session) => matches([...fields, session.title, session.providerId, session.modelId]))
      .sort((left, right) => right.updatedAt - left.updatedAt)
      .map((session) => ({ workspace, session }));
  });
}
