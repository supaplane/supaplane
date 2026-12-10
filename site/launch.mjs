import { desktopDemo, phoneTour } from "./apps.mjs";
import { globeFrame } from "./assets/globe.js";
import { guideIndex, linkTo } from "./layout.mjs";

function orbit(prefix) {
  const fullTurn = 360;
  const marks = [
    "claude",
    "codex",
    "hermes",
    "pi",
    "grok-build",
    "muse",
    "antigravity",
    "opencode",
    "cursor",
  ];
  const step = fullTurn / marks.length;
  return `<div class="harness-orbit" aria-hidden="true">${marks
    .map((slug, index) => {
      const rider = {
        claude: "classic-wave.png",
        pi: "orbit-rider.png",
        opencode: "classic-wave.png",
      }[slug];
      return `<span class="orbit-slot" style="--bearing:${index * step}deg"><span class="satellite">
      <img class="satellite-mark" src="${prefix}assets/harnesses/${slug}.svg" alt="" width="24" height="24">
      ${rider ? `<img class="orbit-rider rider-${slug}" src="${prefix}assets/${rider}" alt="" width="44" height="44">` : ""}
    </span></span>`;
    })
    .join("")}</div>`;
}

function globe(prefix) {
  const classes = ["ocean", "shade", "land", "route"];
  const layers = globeFrame().map(
    (text, index) => `<pre class="globe-${classes[index]}">\n${text}</pre>`,
  );
  return `<div class="atlas-globe">
    <div class="globe-art" aria-hidden="true">${layers.join("")}</div>
    ${orbit(prefix)}
    <button type="button" class="globe-control" aria-label="Play globe rotation" hidden>
      <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><path class="pause-icon" d="M2 1h3v10H2zm5 0h3v10H7z"/><path class="play-icon" d="M2 1l9 5-9 5z"/></svg>
    </button>
  </div>`;
}

export const homepage = {
  title: "Supaplane",
  description:
    "Supaplane is a meta-harness for agents. Run agents across your workspaces and pick up the same session on desktop or phone.",
  render: (prefix) => `<section class="frame home-intro" aria-labelledby="launch-title">
    <div class="title-treatment" data-style="markdown">
      <h1 id="launch-title" aria-label="Your Supaplane"><span class="title-lead"><small aria-hidden="true">#</small> Your</span>
      <span class="title-word" aria-hidden="true"><span>Supaplane</span><span>Supaplane</span><span>Supaplane</span></span></h1>
      <button class="style-cycle" type="button" aria-label="Change title style. Current style: Markdown" hidden><span aria-hidden="true">↻</span> <span class="style-name">Markdown</span></button>
    </div>
    <div class="intro-body"><p>A meta-harness for agents across your workspaces. Review a change at your desk. Ask for the next revision from your phone.</p>
      <a class="start-link" data-download-home href="${linkTo(prefix, "downloads")}">Download Supaplane ↓</a> <a class="pricing-link" href="${linkTo(prefix, "pricing")}">Pricing →</a></div>
    ${globe(prefix)}
  </section>
  ${desktopDemo(prefix)}
  ${phoneTour(prefix)}
  <section class="frame capability-chapter" id="capabilities" aria-labelledby="capabilities-title">
    <h2 id="capabilities-title">What works today<br><em>and what’s next.</em></h2>
    <dl class="capabilities">
      <dt>Orchestration</dt><dd>Start, steer and stop agent sessions across workspaces. <a href="#apps">Try the desktop demo</a>.</dd>
      <dt>Remote access</dt><dd>Connect to a reachable daemon from your phone. An encrypted relay is planned. <a href="#iphone">Try the sample handoff</a>.</dd>
      <dt>Code review</dt><dd>Inspect a file diff when a tool call includes both versions. A dedicated Git review view is planned.</dd>
      <dt>Pull requests</dt><dd>Planned. Open a pull request from a workspace and follow its status.</dd>
      <dt>Plugins</dt><dd>Planned. Install extensions that add tools to your workspace.</dd>
    </dl>
  </section>
  <section class="frame setup-chapter" aria-labelledby="setup-title">
    <div><h2 id="setup-title">Set up <em>your workspace.</em></h2>
    <p>Supaplane has adapters for Claude Code, OpenCode and Cursor. You can connect <a id="more-harnesses" href="${linkTo(prefix, "architecture")}#providers">many more harnesses via ACP</a>. Set up your chosen agent on the computer that runs the session, then follow Quickstart to build Supaplane.</p>
    <pre class="clone-command" aria-label="Clone the Supaplane repository"><code>git clone https://github.com/supaplane/supaplane.git</code></pre></div>
    <nav aria-label="Setup and documentation">${guideIndex(prefix)}</nav>
  </section>`,
};
