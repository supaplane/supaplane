import { useEffect, useState } from "react";
import type {
  HelloAckMessage,
  ProjectState,
  SessionState,
  WorkspaceState,
  WorkspaceChanges,
  WorkspaceChangesArgs,
} from "@echohello/protocol";
import "./inspection-pane.css";

type InspectChanges = (args: WorkspaceChangesArgs) => Promise<WorkspaceChanges>;

type InspectorView = "changes" | "details" | "fleet";

export function InspectionPane({
  project = null,
  workspace,
  session,
  fleetSessions = [],
  hello,
  connected,
  inspectChanges,
  onSelectSession,
  onSteerWorker,
  onInterruptWorker,
  onRequestReview,
  onStopWorker,
}: {
  project?: ProjectState | null;
  workspace: WorkspaceState | null;
  session: SessionState | null;
  fleetSessions?: SessionState[];
  hello: HelloAckMessage | null;
  connected: boolean;
  inspectChanges?: InspectChanges;
  onSelectSession?: (sessionId: string) => void;
  onSteerWorker?: (sessionId: string, prompt: string) => Promise<void>;
  onInterruptWorker?: (sessionId: string) => Promise<void>;
  onRequestReview?: (targetSessionId: string, providerId: string) => Promise<void>;
  onStopWorker?: (sessionId: string) => Promise<void>;
}) {
  const [view, setView] = useState<InspectorView>("changes");
  const [steeringId, setSteeringId] = useState<string | null>(null);
  const [steerText, setSteerText] = useState("");
  const defaultReviewerProvider =
    hello?.capabilities.providers[0] ?? session?.providerId ?? "claude";
  const active: InspectorView = view === "changes" && !inspectChanges ? "details" : view;
  const fleetLabel = `Fleet${fleetSessions.length > 0 ? ` (${fleetSessions.length})` : ""}`;
  return (
    <aside className="inspection-pane" aria-label="Workspace inspection">
      {active === "changes" && inspectChanges ? (
        <Changes
          key={`${workspace?.workspaceId}:${workspace?.cwd}:${connected}`}
          workspace={workspace}
          connected={connected}
          inspectChanges={inspectChanges}
          status={session?.status}
          fleetLabel={fleetLabel}
          onView={setView}
        />
      ) : (
        <>
          <header className="inspection-controls">
            {inspectChanges && (
              <button type="button" onClick={() => setView("changes")} aria-pressed={false}>
                Changes
              </button>
            )}
            <button
              type="button"
              onClick={() => setView("details")}
              aria-pressed={active === "details"}
            >
              Details
            </button>
            <button
              type="button"
              onClick={() => setView("fleet")}
              aria-pressed={active === "fleet"}
            >
              {fleetLabel}
            </button>
          </header>
          {active === "details" ? (
            <div className="inspection-details">
              <h3>Workspace</h3>
              {workspace ? (
                <dl>
                  {project && (
                    <>
                      <dt>Project</dt>
                      <dd>{project.name}</dd>
                    </>
                  )}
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
                    {session.role && (
                      <>
                        <dt>Role</dt>
                        <dd>{session.role}</dd>
                      </>
                    )}
                    <dt>Provider</dt>
                    <dd>{session.providerId}</dd>
                    <dt>Model</dt>
                    <dd>{session.modelId ?? "Provider default"}</dd>
                    <dt>Mode</dt>
                    <dd>{session.modeId ?? "Provider default"}</dd>
                    {session.ownership?.branch && (
                      <>
                        <dt>Owned branch</dt>
                        <dd className="mono">{session.ownership.branch}</dd>
                      </>
                    )}
                    {session.latestReport && (
                      <>
                        <dt>Latest report ({session.latestReport.kind})</dt>
                        <dd>{session.latestReport.summary}</dd>
                      </>
                    )}
                    <dt>Session</dt>
                    <dd className="mono">{session.sessionId}</dd>
                  </dl>
                </>
              )}
            </div>
          ) : (
            <div className="fleet-list">
              <h3>{project ? `${project.name} fleet` : "Project fleet"}</h3>
              {fleetSessions.length === 0 ? (
                <p className="muted">
                  No coordinator or supervised workers are active for this project yet.
                </p>
              ) : (
                fleetSessions.map((member) => {
                  const isWorker = member.role === "worker";
                  const isActive = member.status === "running" || member.status === "waiting";
                  return (
                    <article className="fleet-card" key={member.sessionId}>
                      <div className="fleet-card-head">
                        <button
                          type="button"
                          className="fleet-card-title"
                          onClick={() => onSelectSession?.(member.sessionId)}
                        >
                          {member.title ?? member.sessionId}
                        </button>
                        <span className={`role-chip role-${member.role ?? "standalone"}`}>
                          {member.role ?? "standalone"}
                        </span>
                      </div>
                      <div className="fleet-card-meta">
                        <span>{member.providerId}</span>
                        <span>·</span>
                        <span>{member.status}</span>
                        {member.ownership?.branch && member.ownership.branch !== "HEAD" && (
                          <>
                            <span>·</span>
                            <span className="mono">{member.ownership.branch}</span>
                          </>
                        )}
                      </div>
                      {member.latestReport && (
                        <p className={`fleet-report report-${member.latestReport.kind}`}>
                          <strong>{member.latestReport.kind}:</strong> {member.latestReport.summary}
                        </p>
                      )}
                      {member.role !== "coordinator" && (
                        <div className="fleet-actions">
                          <button
                            type="button"
                            disabled={!connected || !onSteerWorker}
                            onClick={() => {
                              setSteeringId((cur) =>
                                cur === member.sessionId ? null : member.sessionId,
                              );
                              setSteerText("");
                            }}
                          >
                            Steer
                          </button>
                          <button
                            type="button"
                            disabled={!connected || !isActive || !onInterruptWorker}
                            onClick={() => void onInterruptWorker?.(member.sessionId)}
                          >
                            Interrupt
                          </button>
                          {isWorker && (
                            <button
                              type="button"
                              disabled={!connected || !onRequestReview}
                              onClick={() =>
                                void onRequestReview?.(member.sessionId, defaultReviewerProvider)
                              }
                            >
                              Request Review
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={!connected || member.status === "done" || !onStopWorker}
                            onClick={() => void onStopWorker?.(member.sessionId)}
                          >
                            Stop
                          </button>
                        </div>
                      )}
                      {steeringId === member.sessionId && (
                        <form
                          className="fleet-steer-form"
                          onSubmit={(event) => {
                            event.preventDefault();
                            const trimmed = steerText.trim();
                            if (!trimmed) return;
                            void onSteerWorker?.(member.sessionId, trimmed);
                            setSteeringId(null);
                            setSteerText("");
                          }}
                        >
                          <input
                            type="text"
                            value={steerText}
                            onChange={(event) => setSteerText(event.target.value)}
                            placeholder="Steer or send follow-up…"
                            aria-label={`Steer ${member.title ?? member.sessionId}`}
                          />
                          <button type="submit" disabled={!steerText.trim()}>
                            Send
                          </button>
                        </form>
                      )}
                    </article>
                  );
                })
              )}
            </div>
          )}
          <div className="inspection-daemon">
            <h3>Daemon</h3>
            <div className="daemon-facts">
              <span className={`status-dot ${connected ? "tone-connected" : "tone-paused"}`} />
              <span>{connected ? "Connected" : "Offline"}</span>
              <p className="mono">{hello?.serverId ?? "Waiting for handshake"}</p>
            </div>
          </div>
        </>
      )}
    </aside>
  );
}

function Changes({
  workspace,
  connected,
  inspectChanges,
  status,
  fleetLabel,
  onView,
}: {
  workspace: WorkspaceState | null;
  connected: boolean;
  inspectChanges: InspectChanges;
  status: SessionState["status"] | undefined;
  fleetLabel: string;
  onView: (view: InspectorView) => void;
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
        <button type="button" aria-pressed={false} onClick={() => onView("details")}>
          Details
        </button>
        <button type="button" aria-pressed={false} onClick={() => onView("fleet")}>
          {fleetLabel}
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
