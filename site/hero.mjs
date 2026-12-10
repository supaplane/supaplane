import { builtInHarnesses } from "./assets/harnesses.js";
import { harnessDisplay } from "./harness-display.mjs";
import { linkTo, workbenchLayouts } from "./layout.mjs";

function harnessLinks(prefix) {
  return `<nav class="harness-directory" aria-label="Harness setup guides">${builtInHarnesses
    .map(
      ({ id, name }) =>
        `<a href="${linkTo(prefix, "harnesses")}#${id}"><img src="${prefix}assets/harnesses/${id}.svg" alt="" width="20" height="20">${name}</a>`,
    )
    .join("")}
    <a href="${linkTo(prefix, "harnesses")}#acp">More via ACP ↗</a></nav>`;
}

function signature(primary) {
  const tag = primary ? "h1" : "div";
  return `<div class="title-treatment" data-style="markdown"><${tag} class="signature" ${primary ? 'id="launch-title"' : ""}><span class="title-lead">Your</span>
    <span class="title-word"><span>Supaplane</span><span aria-hidden="true">Supaplane</span><span aria-hidden="true">Supaplane</span></span></${tag}>
    <div class="letter-controls"><button class="style-cycle" type="button" hidden>↻ <span class="style-name">Markdown</span></button><button class="title-motion" type="button" hidden>Pause lettering</button></div></div>`;
}

function actions(prefix) {
  return `<div class="hero-actions"><a class="start-link" data-download-home href="${linkTo(prefix, "downloads")}">Download Supaplane ↓</a><a href="${linkTo(prefix, "pricing")}">Pricing →</a></div>`;
}

function sessionIndex() {
  const rows = [
    ["Orchestration", "Assign two agents", "Separate chats"],
    ["Code review", "Revise the departures board", "Line review"],
    ["Pull requests", "Inspect the check results", "Sample PR"],
  ];
  return `<div class="session-index"><p>Atlas <span>/</span> Sample workspace</p><ul>${rows
    .map(
      ([chapter, task, detail]) =>
        `<li><a href="#apps" data-chapter-link="${chapter}"><span>${task}</span><small>${detail}</small><b aria-hidden="true">↗</b></a></li>`,
    )
    .join("")}</ul></div>`;
}

export function hero(prefix, route) {
  const layout = route === "home" ? "spotlight" : route;
  const guides = harnessLinks(prefix);
  const links = actions(prefix);
  if (Object.hasOwn(workbenchLayouts, layout)) {
    const content = `${signature(true)}<div class="workbench-lead"><p>A shared desk for your agents. Work across harnesses, review a change and pick up the same thread on your phone.</p>${links}</div>${harnessDisplay(prefix, layout)}`;
    return `<section class="study study-home" aria-labelledby="launch-title"><div class="frame study-inner">${content}</div></section>`;
  }
  const scenes = {
    handoff: `<div class="handoff-copy">${signature(false)}<h1 id="launch-title">Same session.<br><em>Different seat.</em></h1><p>Review the route label on your desktop. Ask for the airport code back from your phone.</p>${links}</div>
    <figure class="handoff-shots"><a href="#apps"><img src="${prefix}assets/apps/desktop-dark.webp" width="2688" height="1676" alt="Try the Atlas desktop workspace"></a><a href="#iphone"><img src="${prefix}assets/apps/ios-conversation.webp" width="1206" height="2622" alt="Try the inline iPhone conversation"></a></figure>${guides}`,
    sessions: `<div class="index-lead">${signature(false)}<h1 id="launch-title">Pick up<br>the work.</h1><p>Choose an Atlas task to open its controls in the desktop demo.</p>${links}</div>${sessionIndex()}${guides}`,
    note: `<div class="note-mast">${signature(false)}<span>Atlas / Review route labels</span></div><div class="note-lead"><h1 id="launch-title">“Keep the<br>airport code.”</h1><p>A small change needs one more pass. Read the proposed edit, then send the agent a revision from your iPhone.</p>${links}</div>
    <figure class="note-proof"><img src="${prefix}assets/note-passenger.png" alt="" width="220" height="220"><figcaption><code>src/route-label.js</code><del>− Oslo</del><ins>+ Oslo (OSL)</ins><a href="#iphone">Request this revision →</a></figcaption></figure>${guides}`,
  };
  return `<section class="study study-${layout}" aria-labelledby="launch-title"><div class="frame study-inner">${scenes[layout]}</div></section>`;
}
