import type { ComponentProps, ReactElement } from "react";
import { InspectionPane as SessionInspector } from "../../packages/web/src/components/inspection-pane.js";
import { Experiences } from "./experiences.js";

export function InspectionPane({
  workspace,
  session,
  hello,
  connected,
}: ComponentProps<typeof SessionInspector>): ReactElement {
  return (
    <aside id="experience-inspector" aria-label="Experience tools">
      <Experiences />
      <details className="session-details">
        <summary>Workspace details</summary>
        <SessionInspector
          workspace={workspace}
          session={session}
          hello={hello}
          connected={connected}
        />
      </details>
    </aside>
  );
}
