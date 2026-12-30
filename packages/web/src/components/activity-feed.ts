import { workspaceLabel, type WorkbenchState } from "../state/workbench.js";

export type ReadFilter = "All" | "Unread" | "Read";
export type StatusFilter = "Any status" | "Working" | "Not working";
export type ReadTimes = Record<string, number>;
const PREVIEW_LENGTH = 300;

export interface Activity {
  session: WorkbenchState["sessions"][number];
  entries: WorkbenchState["transcripts"][string];
  time: number;
  provider: string;
  workspace: string;
  branch: string | undefined;
  title: string;
  preview: string;
  status: string;
  working: boolean;
  unread: boolean;
}

const statuses = {
  idle: "Idle",
  done: "Done",
  running: "Working",
  waiting: "Needs input",
  paused: "Paused",
  error: "Failed",
};

const names = new Map([
  ["claude", "Claude"],
  ["claude-code", "Claude"],
  ["opencode", "OpenCode"],
  ["codex", "Codex"],
]);
function providerName(id: string): string {
  return names.get(id) ?? (id.charAt(0).toUpperCase() + id.slice(1) || "Agent");
}

export function activityFeed(
  {
    sessions,
    workspaces,
    transcripts,
  }: Pick<WorkbenchState, "sessions" | "workspaces" | "transcripts">,
  reads: ReadTimes,
): Activity[] {
  const byId = new Map(workspaces.map((workspace) => [workspace.workspaceId, workspace]));
  return sessions
    .map((session) => {
      const { sessionId, status } = session;
      const workspace = byId.get(session.workspaceId);
      const entries = transcripts[sessionId] ?? [];
      const last = entries.at(-1);
      const time = Math.max(session.updatedAt, last?.ts ?? 0);
      const provider = providerName(session.providerId);
      let preview = "";
      for (let index = entries.length - 1; index >= 0; index--) {
        const item = entries[index];
        if (item && item.kind !== "reasoning" && item.text.trim()) {
          preview = item.text.slice(0, PREVIEW_LENGTH);
          break;
        }
      }
      return {
        session,
        entries,
        time,
        provider,
        workspace: workspace ? workspaceLabel(workspace) : session.workspaceId,
        branch: workspace?.branch,
        title: session.title?.trim() || `${provider} session`,
        preview:
          session.pendingPermission?.reason || preview || session.summary || statuses[status],
        status: statuses[status],
        working: status === "running",
        unread: (reads[sessionId] ?? -1) < time,
      };
    })
    .sort((left, right) => right.time - left.time);
}

export function filterActivities(
  rows: Activity[],
  read: ReadFilter,
  status: StatusFilter,
): Activity[] {
  return rows.filter(
    (row) =>
      (read === "All" || row.unread === (read === "Unread")) &&
      (status === "Any status" || row.working === (status === "Working")),
  );
}

export function markRead(previous: ReadTimes, rows: Activity[]): ReadTimes {
  const next = { ...previous };
  for (const { session, time } of rows) {
    next[session.sessionId] = Math.max(next[session.sessionId] ?? 0, time);
  }
  return next;
}
