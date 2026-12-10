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
      status: "Built-in",
      target: `${linkTo(prefix, "harnesses")}#${id}`,
    })),
    ...demos.map(([id, name]) => ({ id, name, status: "Atlas demo", target: "#apps" })),
  ];
}

function mark(prefix, item) {
  return `<img width="40" height="40" src="${prefix}assets/harnesses/${item.id}.svg" alt="">`;
}

function itemLink(prefix, item, index) {
  return `<a class="h-item" href="${item.target}" ${item.target === "#apps" ? 'data-chapter-link="Orchestration"' : ""} style="--slot:${index}" aria-label="${item.name}, ${item.status}"><span class="h-mark">${mark(prefix, item)}</span><span class="h-label"><strong>${item.name}</strong><small>${item.status}</small></span></a>`;
}

function controls(carousel) {
  return `<div class="h-controls" hidden>${carousel ? '<button type="button" data-step="-1" aria-label="Previous group">←</button><span class="h-count">1 / 3</span><button type="button" data-step="1" aria-label="Next group">→</button>' : ""}<button type="button" class="h-play">Pause</button></div>`;
}

export function harnessDisplay(prefix, variant) {
  const items = catalog(prefix);
  const links = items.map((item, index) => itemLink(prefix, item, index));
  let view = `<div class="h-track">${links.join("")}</div>`;
  let buttons = "";
  if (variant === "home") {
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
  }
  if (variant === "spotlight") {
    view = `<div class="h-stage"><div class="h-panels">${links.join("")}</div><div class="h-keys" hidden>${items.map((item) => `<button type="button" aria-label="Show ${item.name}">${mark(prefix, item)}</button>`).join("")}</div></div>`;
  }
  return `<section class="h-display h-${variant}" aria-labelledby="h-title"><div class="h-heading"><h2 id="h-title">Explore the harnesses</h2>${buttons}</div>${view}
    <div class="h-foot"><span>3 built-in adapters · 6 additional demo harnesses</span><a href="${linkTo(prefix, "harnesses")}#acp">Connect an ACP harness ↗</a></div></section>`;
}
