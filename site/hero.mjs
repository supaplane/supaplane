import { globeFrame } from "./assets/globe.js";
import { builtInHarnesses } from "./assets/harnesses.js";
import { linkTo } from "./layout.mjs";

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
    .map(
      (
        slug,
        index,
      ) => `<span class="orbit-slot" style="--bearing:${index * step}deg"><span class="satellite">
      <img class="satellite-mark" src="${prefix}assets/harnesses/${slug}.svg" alt="" width="24" height="24">
    </span></span>`,
    )
    .join("")}</div>`;
}

function globe(prefix) {
  const classes = ["ocean", "shade", "land", "route"];
  const layers = globeFrame().map(
    (text, index) => `<pre class="globe-${classes[index]}">\n${text}</pre>`,
  );
  return `<div class="atlas-globe">
    <span class="star-field" aria-hidden="true"></span>
    <div class="globe-art" aria-hidden="true">${layers.join("")}</div>
    ${orbit(prefix)}
    <button type="button" class="globe-control" aria-label="Play hero motion" hidden>
      <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><path class="pause-icon" d="M2 1h3v10H2zm5 0h3v10H7z"/><path class="play-icon" d="M2 1l9 5-9 5z"/></svg>
    </button>
  </div>`;
}

function harnessLinks(prefix) {
  return `<nav class="harness-directory" aria-label="Harness setup guides">
    <h2>Connect a harness</h2><ul>${builtInHarnesses
      .map(
        ({ id, name, command }) =>
          `<li><a href="${linkTo(prefix, "harnesses")}#${id}"><img src="${prefix}assets/harnesses/${id}.svg" alt="" width="24" height="24">
      <span>${name}</span><code>${command}</code><span class="guide-arrow" aria-hidden="true">↗</span></a></li>`,
      )
      .join("")}</ul>
    <a class="other-harness" href="${linkTo(prefix, "harnesses")}#acp">More harnesses via ACP →</a></nav>`;
}

export function hero(prefix, layout) {
  const title = `<div class="title-treatment" data-style="markdown">
    <h1 id="launch-title" aria-label="Your Supaplane"><span class="title-lead"><small aria-hidden="true">#</small> Your</span>
      <span class="title-word" aria-hidden="true"><span>Supaplane</span><span>Supaplane</span><span>Supaplane</span></span></h1>
    <button class="style-cycle" type="button" aria-label="Change title style. Current style: Markdown" hidden><span aria-hidden="true">↻</span> <span class="style-name">Markdown</span></button></div>`;
  const plot = `<figure class="hero-plot">${globe(prefix)}<figcaption><span class="plot-label">Atlas · </span>LIS → OSL / HND</figcaption></figure>`;
  const intro = `<div class="intro-body"><p>A meta-harness for agents across your workspaces. Review their work at your desk and continue the session from your phone.</p>
    <a class="start-link" data-download-home href="${linkTo(prefix, "downloads")}">Download Supaplane ↓</a>
    <a class="pricing-link" href="${linkTo(prefix, "pricing")}">Pricing →</a></div>`;
  const guides = harnessLinks(prefix);
  const contents =
    layout === "broadsheet" ? title + plot + intro + guides : title + intro + plot + guides;
  return `<section class="launch-hero hero-${layout}" ${layout === "home" ? 'data-theme="dark"' : ""} aria-labelledby="launch-title"><div class="frame home-intro">${contents}</div></section>`;
}
