import { useCallback, useEffect, useRef, useState } from "react";
import type { ScheduledTask, TaskRequest } from "@echohello/protocol";
import type { useWorkbench } from "../state/use-workbench.js";
import "./scheduled-tasks.css";

type Workbench = ReturnType<typeof useWorkbench>;

export function useScheduledTasks({ state, schedule }: Workbench) {
  const serverId =
    state.synchronised && state.connection === "connected" ? state.hello?.serverId : undefined;
  const [snapshot, setSnapshot] = useState<{ serverId: string; items: ScheduledTask[] }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  const writing = useRef(false);
  useEffect(() => {
    generation.current += 1;
    writing.current = false;
    setBusy(false);
    setError("");
    setSnapshot(undefined);
  }, [serverId]);
  const request = useCallback(
    async (r: TaskRequest) => {
      if (!serverId || !schedule || writing.current) return false;
      generation.current += 1;
      const token = generation.current;
      const mutation = r.action !== "list";
      if (mutation) {
        writing.current = true;
        setBusy(true);
        setError("");
      }
      try {
        const items = await schedule(serverId, r);
        if (token !== generation.current) return false;
        setSnapshot({ serverId, items });
        return true;
      } catch (e) {
        if (token === generation.current) {
          setError(e instanceof Error ? e.message : "Could not reach the scheduler.");
        }
        return false;
      } finally {
        if (mutation && token === generation.current) {
          writing.current = false;
          setBusy(false);
        }
      }
    },
    [schedule, serverId],
  );
  return {
    serverId,
    items: snapshot?.serverId === serverId ? snapshot?.items : undefined,
    request,
    busy,
    error,
    clearError: () => setError(""),
  };
}

interface Props {
  workbench: Workbench;
  tasks: ReturnType<typeof useScheduledTasks>;
}

function time(ts: number) {
  return new Date(ts).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
function cadence(minutes: number) {
  if (minutes === 1440) return "Daily";
  if (minutes === 60) return "Hourly";
  return `Every ${minutes} min`;
}

export function ScheduledTasks(props: Props) {
  const { serverId, request } = props.tasks;
  const authenticated = !!props.workbench.connection?.authToken;
  useEffect(() => {
    if (!serverId || !authenticated) return;
    const refresh = () => void request({ action: "list" });
    refresh();
    const timer = setInterval(refresh, 5000);
    return () => clearInterval(timer);
  }, [request, serverId, authenticated]);
  if (serverId && !authenticated)
    return (
      <main className="session-library">
        <header>
          <h1>Tasks</h1>
          <p>Scheduling requires an authenticated desktop connection.</p>
        </header>
        <p>
          Open the packaged desktop app, or start both the development daemon and Electron with the
          same SUPAPLANE_AUTH_TOKEN.
        </p>
      </main>
    );
  return <TaskView key={serverId} {...props} />;
}

function TaskView({
  workbench: { state },
  tasks: { items = [], request, busy, error, serverId, clearError },
}: Props) {
  const [selected, setSelected] = useState<string>();
  const [filter, setFilter] = useState("All");
  const [deleting, setDeleting] = useState(false);
  const active = items.filter((t) => t.nextRun !== null).length;
  const visible = items.filter(
    (t) => filter === "All" || (filter === "Active") === (t.nextRun !== null),
  );
  const task = items.find((t) => t.id === selected);
  const choices = state.sessions.flatMap((s) => {
    const w = state.workspaces.find((workspace) => workspace.workspaceId === s.workspaceId);
    if (!w || (task && (w.cwd !== task.cwd || s.providerId !== task.providerId))) return [];
    return [
      {
        sessionId: s.sessionId,
        workspaceId: s.workspaceId,
        cwd: w.cwd,
        providerId: s.providerId,
        label: `${w.cwd} · ${s.providerId} · ${s.title || s.sessionId}`,
      },
    ];
  });
  function select(id?: string) {
    setSelected(id);
    setDeleting(false);
    clearError();
  }
  const running = task?.last?.outcome === "Running";
  return (
    <section className="scheduled-tasks" aria-label="Scheduled tasks">
      <div className="st-list">
        <header>
          <h1>Tasks</h1>
          <span>
            {active} active · {items.length - active} paused
          </span>
          <button type="button" onClick={() => select()}>
            + New task
          </button>
        </header>
        <div className="st-filters">
          {["All", "Active", "Paused"].map((f) => (
            <button
              type="button"
              key={f}
              aria-pressed={filter === f}
              onClick={() => {
                setFilter(f);
                select();
              }}
            >
              {f}
            </button>
          ))}
        </div>
        {!serverId ? (
          <p>Connect to a daemon to manage schedules.</p>
        ) : !visible.length ? (
          <p>
            {items.length
              ? "No tasks in this view."
              : "No scheduled tasks yet. Choose a session and set a repeat interval to get started."}
          </p>
        ) : null}
        {visible.map((t) => (
          <button
            type="button"
            className="st-row"
            key={t.id}
            aria-pressed={t === task}
            onClick={() => select(t.id)}
          >
            <span className="st-letter">{t.providerId[0]?.toUpperCase()}</span>
            <span>
              <small>
                {t.providerId}　/　{t.cwd}
              </small>
              <strong>{t.name}</strong>
              <small>{t.prompt}</small>
            </span>
            <span>
              <small>{t.nextRun === null ? "Paused" : `Next ${time(t.nextRun)}`}</small>
              <small data-outcome={t.last?.outcome}>{t.last?.outcome ?? cadence(t.minutes)}</small>
            </span>
          </button>
        ))}
      </div>
      <div className="st-detail">
        <h2>{task?.name ?? "New task"}</h2>
        {task && (
          <>
            <p>
              {task.providerId}　/　{task.cwd}
              <br />
              {task.sessionId}
              <br />
              Git at activation:{" "}
              {task.gitRef ?? (task.gitRef === null ? "No repository" : "Not recorded")}
            </p>
            <p className="st-prompt">{task.prompt}</p>
            <p>
              {cadence(task.minutes)} ·{" "}
              {task.nextRun === null ? "Paused" : `Next ${time(task.nextRun)}`}
            </p>
            <p>
              Last run: {task.last ? `${time(task.last.at)} · ${task.last.outcome}` : "None yet"}
            </p>
            {task.nextRun !== null && (
              <p>
                {task.resumeAfterRestart
                  ? "Resume this session after daemon restarts."
                  : "Pause on daemon restart."}
              </p>
            )}
            {task.nextRun === null &&
              ["Resume failed", "Target unavailable"].includes(task.last?.outcome ?? "") && (
                <p role="alert">
                  Couldn’t verify the saved session and workspace. Reopen the original conversation
                  in that directory, check the Git ref, then select it below.
                </p>
              )}
            {task.nextRun === null && task.last?.outcome === "Interrupted" && (
              <p role="alert">Check the last turn before resuming. It may have already run.</p>
            )}
            {task.nextRun === null &&
              ["Git ref changed", "Git unavailable"].includes(task.last?.outcome ?? "") && (
                <p role="alert">
                  Check the workspace and switch back to the intended Git ref before resuming.
                </p>
              )}
            {running && <p>Pausing or deleting leaves the current run in progress.</p>}
          </>
        )}
        {error && (
          <p role="alert">
            {error}{" "}
            <button
              type="button"
              onClick={() => {
                clearError();
                void request({ action: "list" });
              }}
            >
              Refresh
            </button>
          </p>
        )}
        {serverId && (!task || (task.nextRun === null && !running)) && (
          <form
            key={task?.id ?? "new"}
            onSubmit={async (e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const data = new FormData(form);
              const target = choices.find((c) => c.sessionId === data.get("session"));
              if (!target || !data.has("consent")) return;
              const { sessionId, workspaceId, cwd, providerId } = target;
              const common = {
                sessionId,
                workspaceId,
                cwd,
                providerId,
                consent: true as const,
                resumeAfterRestart: data.has("restart"),
              };
              if (
                await request(
                  task
                    ? { ...common, action: "resume", id: task.id }
                    : {
                        ...common,
                        action: "create",
                        name: String(data.get("name")),
                        prompt: String(data.get("prompt")),
                        minutes: Number(data.get("minutes")),
                      },
                )
              ) {
                form.reset();
                setFilter("All");
                select();
              }
            }}
          >
            {!task && (
              <label>
                Task name
                <input name="name" required maxLength={100} placeholder="Review recent changes" />
              </label>
            )}
            <label>
              Workspace and session
              <select
                name="session"
                required
                defaultValue={task ? "" : (state.selectedSessionId ?? "")}
                onChange={(e) => {
                  for (const input of e.currentTarget.form?.querySelectorAll<HTMLInputElement>(
                    'input[type="checkbox"]',
                  ) ?? []) {
                    input.checked = false;
                  }
                }}
              >
                <option value="">Choose a session</option>
                {choices.map((c) => (
                  <option key={c.sessionId} value={c.sessionId}>
                    {c.label}
                    {c.sessionId === task?.sessionId ? " (original session)" : ""}
                  </option>
                ))}
              </select>
            </label>
            {!choices.length && (
              <p>
                Start a session {task ? `with ${task.providerId} in ${task.cwd}` : "in a workspace"}{" "}
                first.
              </p>
            )}
            {!task && (
              <>
                <label>
                  Prompt
                  <textarea
                    name="prompt"
                    required
                    maxLength={8000}
                    rows={5}
                    placeholder="What should the agent do?"
                  />
                </label>
                <label>
                  Repeat every (minutes)
                  <input
                    type="number"
                    name="minutes"
                    required
                    min={1}
                    max={10080}
                    defaultValue={60}
                  />
                </label>
              </>
            )}
            <p>
              The first run starts after one interval. Busy sessions and missed runs are skipped.
              Prompts are saved on the daemon.{" "}
              {task
                ? "Resuming binds this task to the selected session and current Git ref."
                : "The current Git branch or detached commit is recorded."}{" "}
              A ref change pauses the task.
            </p>
            <label className="st-consent">
              <input type="checkbox" name="consent" required />
              Allow automatic prompts in this session while the daemon runs, even with this window
              closed.
            </label>
            <label className="st-consent">
              <input type="checkbox" name="restart" />
              Also reopen this Claude or OpenCode session after daemon restarts and continue
              automatic prompts. If verification fails or a run was interrupted, the task pauses.
            </label>
            <button type="submit" className="st-submit" disabled={busy || !choices.length}>
              {task ? "Resume task" : "Create task"}
            </button>
          </form>
        )}
        {task && (
          <div className="st-actions">
            {task.nextRun !== null && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void request({ action: "pause", id: task.id })}
              >
                Pause
              </button>
            )}
            {deleting && (
              <button type="button" onClick={() => setDeleting(false)}>
                Cancel
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                if (!deleting) {
                  setDeleting(true);
                  return;
                }
                if (await request({ action: "delete", id: task.id })) select();
              }}
            >
              {deleting ? "Confirm delete" : "Delete"}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
