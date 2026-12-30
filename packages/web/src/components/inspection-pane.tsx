import { useEffect, useState } from "react";
import type {
  HelloAckMessage,
  SessionState,
  WorkspaceState,
  WorkspaceChanges,
  WorkspaceChangesArgs,
} from "@echohello/protocol";
import "./inspection-pane.css";

type InspectChanges = (args: WorkspaceChangesArgs) => Promise<WorkspaceChanges>;

export function InspectionPane({
  workspace,
  session,
  hello,
  connected,
  inspectChanges,
}: {
  workspace: WorkspaceState | null;
  session: SessionState | null;
  hello: HelloAckMessage | null;
  connected: boolean;
  inspectChanges?: InspectChanges;
}) {
  const [details, setDetails] = useState(false);
  const showDetails = details || !inspectChanges;
  return (
    <aside className="inspection-pane" aria-label="Workspace inspection">
      {showDetails ? (
        <>
          <header className="inspection-controls">
            {inspectChanges && (
              <button type="button" onClick={() => setDetails(false)} aria-pressed={false}>
                Changes
              </button>
            )}
            <button type="button" aria-pressed>
              Details
            </button>
          </header>
          <div className="inspection-details">
            <h3>Workspace</h3>
            {workspace ? (
              <dl>
                <dt>Directory</dt>
                <dd className="mono">{workspace.cwd}</dd>
                <dt>Branch</dt>
                <dd className="mono">{workspace.branch ?? "Not reported by daemon"}</dd>
                <dt>State</dt>
                <dd>{connected ? workspace.freshness : "Last known state - offline"}</dd>
              </dl>
            ) : (
              <p className="muted">Choose a workspace to inspect its details.</p>
            )}
            {session && (
              <>
                <h3>Session</h3>
                <dl>
                  <dt>Status</dt>
                  <dd>{session.status}</dd>
                  <dt>Provider</dt>
                  <dd>{session.providerId}</dd>
                  <dt>Model</dt>
                  <dd>{session.modelId ?? "Provider default"}</dd>
                  <dt>Mode</dt>
                  <dd>{session.modeId ?? "Provider default"}</dd>
                  <dt>Session</dt>
                  <dd className="mono">{session.sessionId}</dd>
                </dl>
              </>
            )}
          </div>
          <div className="inspection-daemon">
            <h3>Daemon</h3>
            <div className="daemon-facts">
              <span className={`status-dot ${connected ? "tone-connected" : "tone-paused"}`} />
              <span>{connected ? "Connected" : "Offline"}</span>
              <p className="mono">{hello?.serverId ?? "Waiting for handshake"}</p>
            </div>
          </div>
        </>
      ) : (
        <Changes
          key={`${workspace?.workspaceId}:${workspace?.cwd}:${connected}`}
          workspace={workspace}
          connected={connected}
          inspectChanges={inspectChanges}
          status={session?.status}
          onDetails={() => setDetails(true)}
        />
      )}
    </aside>
  );
}

function Changes({
  workspace,
  connected,
  inspectChanges,
  status,
  onDetails,
}: {
  workspace: WorkspaceState | null;
  connected: boolean;
  inspectChanges: InspectChanges;
  status: SessionState["status"] | undefined;
  onDetails: () => void;
}) {
  const workspaceId = workspace?.workspaceId;
  const [selected, setSelected] = useState<string>();
  const [data, setData] = useState<WorkspaceChanges>();
  const [error, setError] = useState<string>();
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!connected || !workspaceId) return;
    let active = true;
    async function load(id: string) {
      setLoading(true);
      setError(undefined);
      try {
        const result = await inspectChanges({ workspaceId: id, path: selected });
        if (active) setData(result);
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : "Could not load changes.");
      } finally {
        if (active) setLoading(false);
      }
    }
    void load(workspaceId);
    return () => {
      active = false;
    };
  }, [connected, workspaceId, inspectChanges, selected, revision, status, workspace?.updatedAt]);

  return (
    <>
      <header className="inspection-controls">
        <button type="button" aria-pressed>
          Changes{" "}
          {data && (
            <small>
              {data.files.length}
              {data.truncated && "+"}
            </small>
          )}
        </button>
        <button type="button" aria-pressed={false} onClick={onDetails}>
          Details
        </button>
        <button
          type="button"
          className="inspection-refresh"
          disabled={loading || !workspaceId || !connected}
          onClick={() => setRevision((current) => current + 1)}
        >
          Refresh
        </button>
      </header>
      <div className="inspection-changes" aria-busy={loading}>
        {!workspaceId ? (
          <p>Choose a workspace to see changes.</p>
        ) : !connected ? (
          <p>Connect to inspect changes.</p>
        ) : error ? (
          <p role="alert">{error}</p>
        ) : !data ? (
          <p>Loading changes…</p>
        ) : !data.files.length ? (
          <p>No local changes.</p>
        ) : (
          data.files.map((file) => {
            const split = file.path.lastIndexOf("/") + 1;
            const expanded = file.path === selected;
            return (
              <div key={file.path}>
                <button
                  type="button"
                  className="inspection-file mono"
                  title={file.path}
                  aria-expanded={expanded}
                  onClick={() => setSelected(expanded ? undefined : file.path)}
                >
                  <span className="inspection-path">
                    <span>{file.path.slice(0, split)}</span>
                    {file.path.slice(split)}
                  </span>
                  {file.untracked && <small>New</small>}
                  {file.additions === null ? (
                    <small>—</small>
                  ) : (
                    <>
                      {!!file.additions && (
                        <span className="inspection-added">+{file.additions}</span>
                      )}
                      {!!file.deletions && (
                        <span className="inspection-removed">-{file.deletions}</span>
                      )}
                    </>
                  )}
                  <span aria-hidden>{expanded ? "−" : "+"}</span>
                </button>
                {expanded && (
                  <pre className="inspection-diff mono">
                    {loading
                      ? "Loading diff…"
                      : data.preview?.path !== selected
                        ? "Preview unavailable (binary, large or unreadable file)."
                        : data.preview.diff.split("\n").map((line, index) => (
                            <span
                              key={`${index}:${line}`}
                              className={
                                line.startsWith("+")
                                  ? "inspection-added"
                                  : line.startsWith("-")
                                    ? "inspection-removed"
                                    : undefined
                              }
                            >
                              {line}
                              {"\n"}
                            </span>
                          ))}
                  </pre>
                )}
              </div>
            );
          })
        )}
        {data?.truncated && <p>Showing the first {data.files.length} files.</p>}
      </div>
    </>
  );
}
