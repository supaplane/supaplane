import type { ReactNode } from "react";
import { ActivityMark } from "./ActivityMark.js";

export function EmptyState({
  eyebrow,
  title,
  children,
  action,
  loading = false,
}: {
  eyebrow: string;
  title: string;
  children: ReactNode;
  action?: ReactNode;
  loading?: boolean;
}) {
  return (
    <section className="empty-state" aria-busy={loading}>
      <div className="empty-eyebrow">
        <ActivityMark state={loading ? "working" : "idle"} size={24} />
        <span>{eyebrow}</span>
      </div>
      <h1>{title}</h1>
      <div className="empty-description">{children}</div>
      {action && <div className="empty-actions">{action}</div>}
    </section>
  );
}
