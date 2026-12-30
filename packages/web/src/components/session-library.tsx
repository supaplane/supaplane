import type { SessionState } from "@echohello/protocol";
import { workspaceLabel, type WorkbenchState } from "../state/workbench.js";
import { EmptyState } from "./empty-state.js";

export function SessionLibrary({
  state,
  archived,
  stats,
  restore,
}: {
  state: WorkbenchState;
  archived: SessionState[];
  stats: boolean;
  restore: (session: SessionState) => void;
}) {
  const providers = [...new Set(state.sessions.map((s) => s.providerId))].sort();
  const names = new Map(state.workspaces.map((w) => [w.workspaceId, workspaceLabel(w)]));
  return (
    <main className="session-library">
      <header>
        <h1>{stats ? "Stats" : "Archive"}</h1>
        <p>
          {stats
            ? "Current session counts across all workspaces, including archived sessions."
            : "Archived sessions are hidden from Home until new activity arrives or you restore them."}
        </p>
      </header>
      {stats ? (
        providers.length ? (
          <table>
            <thead>
              <tr>
                <th>Provider</th>
                <th>Running</th>
                <th>Waiting</th>
                <th>Failed</th>
                <th>Done</th>
                <th>Total</th>
              </tr>
            </thead>
            <tbody>
              {[...providers, null].map((provider) => {
                const sessions = state.sessions.filter(
                  (s) => provider === null || s.providerId === provider,
                );
                return (
                  <tr key={provider ?? ""}>
                    <th>{provider ?? "All providers"}</th>
                    {["running", "waiting", "error", "done"].map((status) => (
                      <td key={status}>{sessions.filter((s) => s.status === status).length}</td>
                    ))}
                    <td>{sessions.length}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <EmptyState title="No sessions yet">
            <p>Start a session from Home to see provider activity.</p>
          </EmptyState>
        )
      ) : archived.length ? (
        archived.map((s) => (
          <div className="archive-item" key={s.sessionId}>
            <span>
              {s.title ?? s.providerId}
              <small>
                {names.get(s.workspaceId)} · {s.providerId} · {s.status}
              </small>
            </span>
            <button type="button" className="text-button" onClick={() => restore(s)}>
              Restore
            </button>
          </div>
        ))
      ) : (
        <EmptyState title="No archived sessions">
          <p>Use the archive button in a session header to hide it from Home.</p>
        </EmptyState>
      )}
    </main>
  );
}
