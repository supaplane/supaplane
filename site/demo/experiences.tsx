import { useEffect, useState, type KeyboardEvent, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { ImportSession } from "./experience/import-session.js";
import { Runner } from "./experience/runner.js";
import { GitHubReview } from "./experience/github-review.js";
import { LineReview } from "./experience/line-review.js";
import { Remote } from "./experience/remote.js";
import { Plugins } from "./experience/plugins.js";
import { WebPreview } from "./experience/web-preview.js";
import { mountGuidedTour } from "./guided-tour.js";

const chapters = {
  Orchestration: <Runner delegated={false} />,
  Import: <ImportSession />,
  Subagents: <Runner delegated />,
  Remote: <Remote />,
  "Code review": <LineReview />,
  "Web preview": <WebPreview />,
  "Pull requests": <GitHubReview />,
  Plugins: <Plugins />,
};
const entries = Object.entries(chapters);
function openInspector(): void {
  document
    .querySelector<HTMLButtonElement>(
      '[aria-controls="workspace-inspection"][aria-expanded="false"]',
    )
    ?.click();
}

export function Experiences(): ReactElement {
  const [active, setActive] = useState(0);
  const tabsRoot = document.getElementById("experience-tabs");
  useEffect(() => {
    // Reveal the embed after the renderer has positioned its initial session tab.
    queueMicrotask(() => document.getElementById("root")?.setAttribute("data-demo-ready", ""));
    const transport = document.querySelector<HTMLButtonElement>("#tour-play");
    if (transport) return mountGuidedTour(transport, openInspector);
    openInspector();
    return undefined;
  }, []);
  function choose(index: number): void {
    setActive(index);
    openInspector();
    const inspector = document.getElementById("experience-inspector");
    if (inspector) inspector.scrollTop = 0;
  }
  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number): void {
    const destinations: Record<string, number> = {
      ArrowRight: (index + 1) % entries.length,
      ArrowLeft: (index + entries.length - 1) % entries.length,
      Home: 0,
      End: entries.length - 1,
    };
    const next = destinations[event.key];
    if (next === undefined) return;
    event.preventDefault();
    document.getElementById(`tour-tab-${next}`)?.focus();
    choose(next);
  }
  const controls = (
    <div className="tour-strip">
      <div role="tablist" aria-label="Desktop experiences">
        {entries.map(([name], index) => (
          <button
            type="button"
            key={name}
            role="tab"
            id={`tour-tab-${index}`}
            aria-controls={`tour-panel-${index}`}
            aria-selected={active === index}
            tabIndex={active === index ? 0 : -1}
            onKeyDown={(event) => navigate(event, index)}
            onClick={() => choose(index)}
          >
            {name}
          </button>
        ))}
      </div>
      <button type="button" id="tour-play">
        Play tour
      </button>
    </div>
  );
  return (
    <>
      {tabsRoot && createPortal(controls, tabsRoot)}
      {entries.map(([name, panel], index) => (
        <section
          key={name}
          role="tabpanel"
          data-chapter={name}
          hidden={active !== index}
          id={`tour-panel-${index}`}
          aria-labelledby={`tour-tab-${index}`}
        >
          {panel}
        </section>
      ))}
    </>
  );
}
