import { providerBrand } from "@echohello/client";
import { type KeyboardEvent, useCallback, useEffect, useId, useRef, useState } from "react";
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

export type FleetAction = "steer" | "interrupt" | "review" | "stop";

export interface FleetCardStatus {
  pending: FleetAction | null;
  error: string | null;
}

export type FleetStatusMap = Record<string, FleetCardStatus>;

export type FleetStatusEvent =
  | { type: "start"; sessionId: string; action: FleetAction }
  | { type: "settle"; sessionId: string }
  | { type: "fail"; sessionId: string; message: string };

const IDLE: FleetCardStatus = { pending: null, error: null };

/** Per-card action state. A card that is already pending ignores further starts. */
export function reduceFleetStatus(state: FleetStatusMap, event: FleetStatusEvent): FleetStatusMap {
  const current = state[event.sessionId] ?? IDLE;
  if (event.type === "start") {
    if (current.pending) return state;
    return { ...state, [event.sessionId]: { pending: event.action, error: null } };
  }
  if (event.type === "fail") {
    return { ...state, [event.sessionId]: { pending: null, error: event.message } };
  }
  return { ...state, [event.sessionId]: IDLE };
}

/** WAI-ARIA tablist key handling: arrows wrap, Home and End jump to the ends. */
export function nextTabId(
  ids: readonly InspectorView[],
  current: InspectorView,
  key: string,
): InspectorView | null {
  const index = ids.indexOf(current);
  if (index === -1 || ids.length === 0) return null;
  switch (key) {
    case "ArrowRight":
      return ids[(index + 1) % ids.length] ?? null;
    case "ArrowLeft":
      return ids[(index - 1 + ids.length) % ids.length] ?? null;
    case "Home":
      return ids[0] ?? null;
    case "End":
      return ids[ids.length - 1] ?? null;
    default:
      return null;
  }
}

/** Falls back to the fleet members when the project itself has not loaded. */
export function fleetHeading(
  project: ProjectState | null | undefined,
  members: readonly SessionState[],
): string {
  if (project?.name) return `${project.name} fleet`;
  const lead = members.find((member) => member.role === "coordinator") ?? members[0];
  if (!lead) return "Project fleet";
  return `${lead.title?.trim() || lead.providerId} fleet`;
}

function failureMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  if (typeof error === "string" && error.trim()) return error;
  return fallback;
}

export function InspectionPane({
  project = null,
  workspace,
  session,
  fleetSessions = [],
  hello,
  connected,
  loading = false,
  inspectChanges,
  initialView = "changes",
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
  loading?: boolean;
  inspectChanges?: InspectChanges;
  initialView?: InspectorView;
  onSelectSession?: (sessionId: string) => void;
  onSteerWorker?: (sessionId: string, prompt: string) => Promise<void>;
  onInterruptWorker?: (sessionId: string) => Promise<void>;
  onRequestReview?: (targetSessionId: string, providerId: string) => Promise<void>;
  onStopWorker?: (sessionId: string) => Promise<void>;
}) {
  const baseId = useId();
  const tabRefs = useRef<Partial<Record<InspectorView, HTMLButtonElement | null>>>({});
  const inFlight = useRef<Set<string>>(new Set());
  const [view, setView] = useState<InspectorView>(initialView);
  const [steeringId, setSteeringId] = useState<string | null>(null);
  const [steerText, setSteerText] = useState("");
  const [status, setStatus] = useState<FleetStatusMap>({});
  const [reviewers, setReviewers] = useState<Record<string, string>>({});

  const tabIds: InspectorView[] = inspectChanges
    ? ["changes", "details", "fleet"]
    : ["details", "fleet"];
  const active: InspectorView = tabIds.includes(view) ? view : "details";
  const fleetLabel = `Fleet${fleetSessions.length > 0 ? ` (${fleetSessions.length})` : ""}`;
  const tabLabels: Record<InspectorView, string> = {
    changes: "Changes",
    details: "Details",
    fleet: fleetLabel,
  };
  const providerOptions = hello?.capabilities.providers.length
    ? hello.capabilities.providers
    : [session?.providerId ?? "claude"];

  const runAction = useCallback(
    async (sessionId: string, action: FleetAction, run: () => Promise<void>): Promise<boolean> => {
      if (inFlight.current.has(sessionId)) return false;
      inFlight.current.add(sessionId);
      setStatus((current) => reduceFleetStatus(current, { type: "start", sessionId, action }));
      try {
        await run();
        setStatus((current) => reduceFleetStatus(current, { type: "settle", sessionId }));
        return true;
      } catch (error) {
        setStatus((current) =>
          reduceFleetStatus(current, {
            type: "fail",
            sessionId,
            message: failureMessage(error, "The daemon rejected this action."),
          }),
        );
        return false;
      } finally {
        inFlight.current.delete(sessionId);
      }
    },
    [],
  );

  function onTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const next = nextTabId(tabIds, active, event.key);
    if (!next) return;
    event.preventDefault();
    setView(next);
    tabRefs.current[next]?.focus();
  }

  return (
    <aside className="inspection-pane" aria-label="Workspace inspection">
      <div
        className="inspection-controls"
        role="tablist"
        aria-label="Inspector views"
        onKeyDown={onTabKeyDown}
      >
        {tabIds.map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`${baseId}-tab-${id}`}
            ref={(node) => {
              tabRefs.current[id] = node;
            }}
            aria-selected={active === id}
            aria-controls={`${baseId}-panel-${id}`}
            tabIndex={active === id ? 0 : -1}
            onClick={() => setView(id)}
          >
            {tabLabels[id]}
          </button>
        ))}
      </div>
      {active === "changes" && inspectChanges ? (
        <Changes
          key={`${workspace?.workspaceId}:${workspace?.cwd}:${connected}`}
          panelId={`${baseId}-panel-changes`}
          labelledBy={`${baseId}-tab-changes`}
          workspace={workspace}
          connected={connected}
          inspectChanges={inspectChanges}
          status={session?.status}
        />
      ) : active === "details" ? (
        <div
          className="inspection-details"
          role="tabpanel"
          id={`${baseId}-panel-details`}
          aria-labelledby={`${baseId}-tab-details`}
        >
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
        <div
          className="fleet-list"
          role="tabpanel"
          id={`${baseId}-panel-fleet`}
          aria-labelledby={`${baseId}-tab-fleet`}
        >
          <h3>{fleetHeading(project, fleetSessions)}</h3>
          {!connected ? (
            <p className="muted" role="status">
              Reconnecting to the daemon — fleet status updates once it reconnects.
            </p>
          ) : loading ? (
            <p className="muted" role="status">
              Loading fleet sessions…
            </p>
          ) : fleetSessions.length === 0 ? (
            <p className="muted">
              No coordinator or supervised workers are active for this project yet.
            </p>
          ) : (
            fleetSessions.map((member) => {
              const isWorker = member.role === "worker";
              const isActive = member.status === "running" || member.status === "waiting";
              const card = status[member.sessionId] ?? IDLE;
              const pending = card.pending;
              const busy = pending !== null;
              const title = member.title ?? member.sessionId;
              const reviewer = reviewers[member.sessionId] ?? providerOptions[0] ?? "claude";
              return (
                <article className="fleet-card" key={member.sessionId} aria-busy={busy}>
                  <div className="fleet-card-head">
                    <button
                      type="button"
                      className="fleet-card-title"
                      onClick={() => onSelectSession?.(member.sessionId)}
                    >
                      {title}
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
                        disabled={!connected || !onSteerWorker || busy}
                        aria-expanded={steeringId === member.sessionId}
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
                        disabled={!connected || !isActive || !onInterruptWorker || busy}
                        onClick={() => {
                          if (onInterruptWorker)
                            void runAction(member.sessionId, "interrupt", () =>
                              onInterruptWorker(member.sessionId),
                            );
                        }}
                      >
                        {pending === "interrupt" ? "Interrupting…" : "Interrupt"}
                      </button>
                      {isWorker && (
                        <>
                          <label className="fleet-review-provider">
                            <span>Reviewer</span>
                            <select
                              value={reviewer}
                              disabled={!connected || busy}
                              aria-label={`Reviewer provider for ${title}`}
                              onChange={(event) =>
                                setReviewers((cur) => ({
                                  ...cur,
                                  [member.sessionId]: event.target.value,
                                }))
                              }
                            >
                              {providerOptions.map((id) => (
                                <option key={id} value={id}>
                                  {providerBrand(id).label}
                                </option>
                              ))}
                            </select>
                          </label>
                          <button
                            type="button"
                            disabled={!connected || !onRequestReview || busy}
                            onClick={() => {
                              if (onRequestReview)
                                void runAction(member.sessionId, "review", () =>
                                  onRequestReview(member.sessionId, reviewer),
                                );
                            }}
                          >
                            {pending === "review" ? "Requesting…" : "Request Review"}
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        disabled={!connected || member.status === "done" || !onStopWorker || busy}
                        onClick={() => {
                          if (onStopWorker)
                            void runAction(member.sessionId, "stop", () =>
                              onStopWorker(member.sessionId),
                            );
                        }}
                      >
                        {pending === "stop" ? "Stopping…" : "Stop"}
                      </button>
                    </div>
                  )}
                  {card.error && (
                    <p className="fleet-error" role="alert">
                      {card.error}
                    </p>
                  )}
                  {steeringId === member.sessionId && (
                    <form
                      className="fleet-steer-form"
                      onSubmit={async (event) => {
                        event.preventDefault();
                        const trimmed = steerText.trim();
                        if (!trimmed || !onSteerWorker) return;
                        const sent = await runAction(member.sessionId, "steer", () =>
                          onSteerWorker(member.sessionId, trimmed),
                        );
                        // Keep the form and its text open so a failed steer can be retried.
                        if (!sent) return;
                        setSteeringId(null);
                        setSteerText("");
                      }}
                    >
                      <input
                        type="text"
                        value={steerText}
                        onChange={(event) => setSteerText(event.target.value)}
                        placeholder="Steer or send follow-up…"
                        aria-label={`Steer ${title}`}
                      />
                      <button type="submit" disabled={!steerText.trim() || busy}>
                        {pending === "steer" ? "Sending…" : "Send"}
                      </button>
                    </form>
                  )}
                </article>
              );
            })
          )}
        </div>
      )}
      {active !== "changes" && (
        <div className="inspection-daemon">
          <h3>Daemon</h3>
          <div className="daemon-facts">
            <span className={`status-dot ${connected ? "tone-connected" : "tone-paused"}`} />
            <span>{connected ? "Connected" : "Offline"}</span>
            <p className="mono">{hello?.serverId ?? "Waiting for handshake"}</p>
          </div>
        </div>
      )}
    </aside>
  );
}

function Changes({
  panelId,
  labelledBy,
  workspace,
  connected,
  inspectChanges,
  status,
}: {
  panelId: string;
  labelledBy: string;
  workspace: WorkspaceState | null;
  connected: boolean;
  inspectChanges: InspectChanges;
  status: SessionState["status"] | undefined;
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
    <div role="tabpanel" id={panelId} aria-labelledby={labelledBy}>
      <div className="inspection-toolbar">
        {data && (
          <small>
            {data.files.length}
            {data.truncated && "+"} {data.files.length === 1 ? "file" : "files"}
          </small>
        )}
        <button
          type="button"
          className="inspection-refresh"
          disabled={loading || !workspaceId || !connected}
          onClick={() => setRevision((current) => current + 1)}
        >
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>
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
    </div>
  );
}
