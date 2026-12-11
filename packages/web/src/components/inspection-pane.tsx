import type { HelloAckMessage, SessionState, WorkspaceState } from "@echohello/protocol";

export function InspectionPane({
  workspace,
  session,
  hello,
  connected,
}: {
  workspace: WorkspaceState | null;
  session: SessionState | null;
  hello: HelloAckMessage | null;
  connected: boolean;
}) {
  return (
    <aside className="inspection-pane" aria-label="Workspace inspection">
      <header className="inspection-header">
        <h2>Inspector</h2>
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
    </aside>
  );
}
