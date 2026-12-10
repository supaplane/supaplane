import { useState, type KeyboardEvent, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { Runner } from "./experience/runner.js";
import { GitHubReview } from "./experience/github-review.js";
import { LineReview } from "./experience/line-review.js";
import { WebPreview } from "./experience/web-preview.js";
const tabs = ["Harnesses", "Subagents", "Line review", "Web preview", "GitHub"] as const;
type Tab = (typeof tabs)[number];
export function Experiences({ inspector }: { inspector: HTMLElement }): ReactElement {
  const [active, setActive] = useState<Tab>("Harnesses");
  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number): void {
    const destinations: Record<string, number> = {
      ArrowRight: (index + 1) % tabs.length,
      ArrowLeft: (index + tabs.length - 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    };
    const next = destinations[event.key];
    if (next === undefined) return;
    event.preventDefault();
    document.getElementById(`tour-tab-${next}`)?.focus();
    setActive(tabs[next] ?? "Harnesses");
  }
  const tabBar = (
    <div className="tour-strip">
      <strong>Offline experiences</strong>
      <div role="tablist" aria-label="Desktop experiences">
        {tabs.map((tab, index) => (
          <button
            type="button"
            key={tab}
            role="tab"
            id={`tour-tab-${index}`}
            aria-controls={`tour-panel-${index}`}
            aria-selected={active === tab}
            tabIndex={active === tab ? 0 : -1}
            onKeyDown={(event) => navigate(event, index)}
            onClick={() => setActive(tab)}
          >
            {tab}
          </button>
        ))}
      </div>
    </div>
  );
  return (
    <>
      {tabBar}
      {createPortal(
        tabs.map((tab, index) => (
          <section
            key={tab}
            role="tabpanel"
            hidden={active !== tab}
            id={`tour-panel-${index}`}
            aria-labelledby={`tour-tab-${index}`}
          >
            {tab === "Harnesses" && <Runner delegated={false} />}
            {tab === "Subagents" && <Runner delegated />}
            {tab === "Line review" && <LineReview />}
            {tab === "Web preview" && <WebPreview />}
            {tab === "GitHub" && <GitHubReview />}
          </section>
        )),
        inspector,
      )}
    </>
  );
}
