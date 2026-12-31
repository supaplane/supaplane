import { providerActivity, providerBrand } from "@echohello/client";
import type { SessionState } from "@echohello/protocol";
import { useId, useState } from "react";
import claude from "../../../../brand/providers/claude.png";
import codex from "../../../../brand/providers/codex.png";
import cursor from "../../../../brand/providers/cursor.png";
import opencode from "../../../../brand/providers/opencode.png";
import pi from "../../../../brand/providers/pi.png";

const marks = { claude, codex, cursor, opencode, pi };

export function ProviderMark({ id }: { id: string }) {
  const { mark, label } = providerBrand(id);
  return mark ? (
    <span
      aria-hidden="true"
      className={`provider-mark ${mark}`}
      style={{ maskImage: `url(${marks[mark]})` }}
    />
  ) : (
    <span aria-hidden="true">{label[0]?.toUpperCase()}</span>
  );
}

export function SessionRow({
  session,
  selected,
  onSelect,
  theme,
  nested = false,
}: {
  session: SessionState;
  selected: boolean;
  onSelect: () => void;
  theme: "dark" | "light";
  nested?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const { items, visible, extra, working, approvals } = providerActivity(session);
  const title = session.title || providerBrand(session.providerId).label;
  const roleLabel =
    session.role === "coordinator"
      ? "Coordinator"
      : session.role === "worker"
        ? "Worker"
        : session.role === "reviewer"
          ? "Reviewer"
          : null;
  const branch =
    session.ownership?.branch && session.ownership.branch !== "HEAD"
      ? session.ownership.branch
      : undefined;
  const report = session.latestReport;
  return (
    <div>
      <div
        className={`session-row ${selected ? "selected" : ""} ${session.role === "coordinator" ? "coordinator-row" : ""} ${nested ? "nested-session-row" : ""}`}
      >
        <button
          type="button"
          className="provider-stack"
          onKeyDown={(event) => {
            if (open && event.key === "Escape") {
              event.stopPropagation();
              setOpen(false);
              event.currentTarget.focus();
            }
          }}
          aria-label={
            extra > 0
              ? `Agent activity for ${title}. ${extra} more provider${extra === 1 ? "" : "s"} not shown.`
              : `Agent activity for ${title}`
          }
          title={extra > 0 ? `${extra} more provider${extra === 1 ? "" : "s"}` : undefined}
          aria-controls={panel}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {visible.map((item, index) => (
            <span
              key={item.bindingId}
              className="provider-coin"
              data-history={item.past}
              style={{
                backgroundColor: item.past
                  ? "var(--coin-history)"
                  : providerBrand(item.providerId)[theme],
              }}
            >
              {extra > 0 && index === visible.length - 1 ? (
                `+${extra}`
              ) : (
                <ProviderMark id={item.providerId} />
              )}
            </span>
          ))}
        </button>
        <button
          type="button"
          className="session-link"
          onClick={onSelect}
          title={report ? `${title} — ${report.summary}` : title}
          aria-current={selected ? "page" : undefined}
        >
          <span className="session-link-copy">
            <span className="session-title">{title}</span>
            {(roleLabel || branch || report) && (
              <span className="session-chips">
                {roleLabel && <span className={`role-chip role-${session.role}`}>{roleLabel}</span>}
                {branch && (
                  <span className="branch-chip mono" title={branch}>
                    {branch}
                  </span>
                )}
                {report && (
                  <span className={`report-chip report-${report.kind}`} title={report.summary}>
                    {report.kind}
                  </span>
                )}
              </span>
            )}
          </span>
          {working > 0 && (
            <small className="coin-working">
              ● {working}
              <span className="sr-only"> working</span>
            </small>
          )}
          {approvals > 0 && (
            <small className="coin-approval">
              ! {approvals}
              <span className="sr-only"> awaiting approval</span>
            </small>
          )}
          {!working && !approvals && <small>{session.status}</small>}
        </button>
      </div>
      <div className="agent-details" hidden={!open} id={panel}>
        {items.map((item) => (
          <div key={item.bindingId}>
            <ProviderMark id={item.providerId} />
            <span>
              {providerBrand(item.providerId).label} {session.providerActivity && item.bindingId}
              <br />
              {item.details}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
