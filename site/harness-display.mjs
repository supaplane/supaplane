import { spotlightCube } from "./harness-profiles.mjs";
import { builtInHarnesses } from "./assets/harnesses.js";
import { linkTo } from "./layout.mjs";

const demos = [
  ["codex", "Codex"],
  ["hermes", "Hermes"],
  ["pi", "Pi"],
  ["grok-build", "Grok Build"],
  ["muse", "Muse Code"],
  ["antigravity", "Antigravity"],
];

function catalog(prefix) {
  return [
    ...builtInHarnesses.map(({ id, name }) => ({
      id,
      name,
      status: "Setup guide",
      target: `${linkTo(prefix, "harnesses")}#${id}`,
    })),
    ...demos.map(([id, name]) => ({ id, name, status: "Atlas demo", target: "#apps" })),
  ];
}

function mark(prefix, item) {
  return `<img width="40" height="40" src="${prefix}assets/harnesses/${item.id}.svg" alt="">`;
}

function itemLink(prefix, item, { index, minimal }) {
  return `<a class="h-item" href="${item.target}" ${item.target === "#apps" ? 'data-chapter-link="Orchestration"' : ""} style="--slot:${index}" aria-label="${item.name}, ${item.status}"><span class="h-mark">${mark(prefix, item)}</span><span class="h-label"><strong>${item.name}</strong>${minimal ? "" : `<small>${item.status}</small>`}</span></a>`;
}

function controls(carousel) {
  return `<div class="h-controls" hidden>${carousel ? '<button type="button" data-step="-1" aria-label="Previous group">←</button><span class="h-count">1 / 3</span><button type="button" data-step="1" aria-label="Next group">→</button>' : ""}<button type="button" class="h-play">Pause</button></div>`;
}

export function harnessDisplay(prefix, variant) {
  const items = catalog(prefix);
  const links = items.map((item, index) =>
    itemLink(prefix, item, { index, minimal: variant === "carousel" }),
  );
  let view = `<div class="h-track">${links.join("")}</div>`;
  let buttons = "";
  let patterns = "";
  if (variant === "carousel") {
    const groupSize = 3;
    const groups = [];
    for (let start = 0; start < items.length; start += groupSize) {
      groups.push(`<div class="h-page">${links.slice(start, start + groupSize).join("")}</div>`);
    }
    view = `<div class="h-track">${groups.join("")}</div>`;
    buttons = controls(true);
  }
  if (variant === "orbit") {
    view = `<div class="h-sky"><div class="h-track">${links.join("")}</div><span class="h-hub" hidden aria-hidden="true"><span>Atlas</span><br><small>workspace</small></span></div>`;
    buttons = controls(false);
    patterns = `<div class="orbit-patterns" role="group" aria-label="Orbit pattern" hidden>${["Ellipse", "Halo", "Binary"].map((label, index) => `<button type="button" data-path="${label.toLowerCase()}" aria-pressed="${index === 0}">${label}</button>`).join("")}</div>`;
  }
  if (variant === "spotlight") {
    view = spotlightCube(prefix, items);
  }
  return `<section class="h-display h-${variant}" aria-labelledby="h-title"><div class="h-heading"><h2 id="h-title">Explore the harnesses</h2>${buttons}</div>${patterns}${view}
    <div class="h-foot">${variant === "carousel" ? "" : "<span>3 setup guides · 6 additional harnesses in the Atlas demo</span>"}<a href="${linkTo(prefix, "harnesses")}#acp">Connect an ACP harness ↗</a></div></section>`;
}
