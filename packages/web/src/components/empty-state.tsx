import type { ReactNode } from "react";
import { ActivityMark } from "./ActivityMark.js";

export function EmptyState({
  title,
  children,
  action,
  loading = false,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
  loading?: boolean;
}) {
  return (
    <section className="empty-state" aria-busy={loading}>
      <ActivityMark state={loading ? "working" : "idle"} size={32} />
      <h2>{title}</h2>
      <div className="empty-description">{children}</div>
      {action && <div className="empty-actions">{action}</div>}
    </section>
  );
}
