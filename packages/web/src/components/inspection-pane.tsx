import type { HelloAckMessage, SessionState, WorkspaceState } from "@echohello/protocol";
import { FoldIcon } from "./fold-icon.js";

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
      <div className="inspection-summary">
        <span className={`status-dot tone-${session?.status ?? "idle"}`} />
        <span>{session ? session.status : "No active session"}</span>
        <button
          type="button"
          disabled
          title="Merge is not implemented by this daemon"
          className="planned-merge"
        >
          Merge
        </button>
      </div>
      <div className="inspection-tabs">
        <span className="active-tab">Session</span>
        <button type="button" disabled title="Git changes are not available from this daemon">
          Changes
        </button>
        <button type="button" disabled title="File browsing is not available from this daemon">
          All files
        </button>
      </div>
      <div className="inspection-details">
        <h2>Workspace</h2>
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
            <h2>Agent session</h2>
            <dl>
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
        <div className="planned-note">
          <FoldIcon name="changes" />
          <p>
            Git review and merge are planned. This daemon does not report changed files or merge
            readiness.
          </p>
        </div>
      </div>
      <div className="inspection-daemon">
        <div className="inspection-tabs">
          <span>Run</span>
          <span className="active-tab">Daemon</span>
        </div>
        <div className="daemon-facts">
          <span className={`status-dot ${connected ? "tone-idle" : "tone-paused"}`} />
          <span>{connected ? "Connected" : "Offline"}</span>
          <p className="mono">{hello?.serverId ?? "Waiting for handshake"}</p>
          <p className="muted">Terminal access is not available in this renderer.</p>
        </div>
      </div>
    </aside>
  );
}
