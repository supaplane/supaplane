import { useState, type ReactElement } from "react";

import { inspectSampleHost } from "../use-sample-workbench.js";

const hosts = [
  { name: "Atlas MacBook", address: "localhost:17687", kind: "This computer" },
  { name: "Build box", address: "atlas-build.test:17687", kind: "Remote development host" },
] as const;

export function Remote(): ReactElement {
  const [host, setHost] = useState<(typeof hosts)[number]>(hosts[0]);
  const choices = hosts.map((item) => (
    <button
      key={item.name}
      type="button"
      aria-pressed={host.name === item.name}
      data-guide={item === hosts[1] ? "build-host" : "local-host"}
      popoverTarget="host-picker"
      popoverTargetAction="hide"
      onClick={() => {
        setHost(item);
        inspectSampleHost(item.name, item.address);
      }}
    >
      <span className="status-dot tone-idle" />
      <span>
        <strong>{item.name}</strong>
        <small>{item.kind}</small>
      </span>
      <code>{item.address}</code>
    </button>
  ));
  return (
    <>
      <p className="tour-eyebrow">Remote / sample hosts</p>
      <h2>{host.name}</h2>
      <p>The host runs the sessions. Your phone can follow their work.</p>
      <div className="host-readout">
        <span className="status-dot tone-idle" /> {host.address}
      </div>
      <button type="button" popoverTarget="host-picker" data-guide="hosts">
        Switch host…
      </button>
      <div popover="auto" id="host-picker" role="group" aria-label="Sample hosts">
        <h3>Workspace hosts</h3>
        {choices}
      </div>
      <div className="sample-log">
        <code>Host status</code>
        <p>{[host.name, "workspace · Atlas", "sample daemon · ready"].join("\n")}</p>
      </div>
    </>
  );
}
