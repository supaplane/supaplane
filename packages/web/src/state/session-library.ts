import type { SessionState } from "@echohello/protocol";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { useWorkbench } from "./use-workbench.js";
import { readVersions, SessionMetadataClient } from "./session-metadata.js";
import { workspaceLabel, type WorkbenchState } from "./workbench.js";

export { readVersions as readArchive };

const POLL_MS = 5000;

export function archivable(state: WorkbenchState, session: SessionState) {
  return (
    !state.pending[session.sessionId] &&
    !session.pendingPermission &&
    session.status !== "running" &&
    session.status !== "waiting"
  );
}

function version(state: WorkbenchState, session: SessionState) {
  return Math.max(session.updatedAt, state.transcripts[session.sessionId]?.at(-1)?.ts ?? 0);
}

export function useSessionLibrary({ state, sessionMetadata }: ReturnType<typeof useWorkbench>) {
  const serverId = state.hello?.serverId ?? "";
  const client = useMemo(
    () => new SessionMetadataClient(serverId, sessionMetadata),
    [serverId, sessionMetadata],
  );
  const { reads, archives } = useSyncExternalStore(client.subscribe, client.getSnapshot);
  useEffect(() => {
    if (!serverId || !state.synchronised) return;
    const refresh = () => {
      if (!document.hidden) void client.sync();
    };
    refresh();
    const timer = window.setInterval(refresh, POLL_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [client, serverId, state.synchronised]);
  const archive = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(archives)
          .filter(([, item]) => item.hidden)
          .map(([id, item]) => [id, item.version]),
      ),
    [archives],
  );
  async function change(session: SessionState, hide: boolean) {
    if (hide && !archivable(state, session)) return false;
    return client.change(session.sessionId, version(state, session), hide);
  }
  return { ...splitSessions(state, archive), change, reads, acknowledge: client.acknowledge };
}

export function splitSessions(state: WorkbenchState, archive: Record<string, number>) {
  const archived: SessionState[] = [];
  const visible: SessionState[] = [];
  for (const session of state.sessions) {
    const hidden =
      archivable(state, session) && archive[session.sessionId] === version(state, session);
    (hidden ? archived : visible).push(session);
  }
  return { archived, visible };
}

export function searchLibrary(state: WorkbenchState, input: string) {
  const words = input.toLowerCase().trim().split(/\s+/);
  const matches = (text: string) => words.every((word) => text.toLowerCase().includes(word));
  const workspaces = state.workspaces.map((w) => ({
    type: "workspace" as const,
    id: w.workspaceId,
    title: workspaceLabel(w),
    detail: w.cwd,
    search: [w.repoName, w.branch, w.summary, w.cwd].join(" "),
    updatedAt: w.updatedAt,
  }));
  const names = new Map(workspaces.map((w) => [w.id, w.title]));
  const results = workspaces.filter((w) => matches(w.title + " " + w.search));
  const sessions = state.sessions.flatMap((s) => {
    const title = s.title || s.summary || `${s.providerId} session`;
    const detail = [names.get(s.workspaceId), s.providerId, s.status].filter(Boolean).join(" · ");
    const metadataMatch = matches([title, detail, s.summary].join(" "));
    const hit = metadataMatch
      ? undefined
      : state.transcripts[s.sessionId]?.find(
          (entry) =>
            (entry.kind === "user" || entry.kind === "message") &&
            !entry.render &&
            matches(entry.text),
        );
    if (!hit && !metadataMatch) return [];
    return [
      {
        type: "session" as const,
        id: s.sessionId,
        title,
        detail: hit?.text.slice(0, 180) || detail,
        updatedAt: s.updatedAt,
      },
    ];
  });
  return [...results, ...sessions].sort((a, b) => b.updatedAt - a.updatedAt);
}
