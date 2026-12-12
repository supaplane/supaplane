import { chapterAnchors } from "./apps.mjs";
import { spotlightCube } from "./harness-profiles.mjs";
import { builtInHarnesses } from "./assets/harnesses.js";
import { linkTo } from "./layout.mjs";

const demos = [
  ["codex", "Codex"],
  ["hermes", "Hermes"],
  ["pi", "Pi"],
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
    ...demos.map(([id, name]) => ({
      id,
      name,
      status: "Atlas demo",
      target: `#${chapterAnchors.Orchestration}`,
    })),
  ];
}

function mark(prefix, item) {
  return `<img width="40" height="40" src="${prefix}assets/harnesses/${item.id}.svg" alt="">`;
}

function itemLink(prefix, item, { index, minimal }) {
  return `<a class="h-item" href="${item.target}" style="--slot:${index}" aria-label="${item.name}, ${item.status}"><span class="h-mark">${mark(prefix, item)}</span><span class="h-label"><strong>${item.name}</strong>${minimal ? "" : `<small>${item.status}</small>`}</span></a>`;
}

export function harnessDisplay(prefix, variant) {
  const items = catalog(prefix);
  const more = {
    id: "more",
    name: "And many more providers",
    status: "Connect via ACP",
    target: `${linkTo(prefix, "harnesses")}#acp`,
  };
  if (variant !== "carousel") items.push(more);
  const links = items.map((item, index) =>
    itemLink(prefix, item, { index, minimal: variant === "carousel" }),
  );
  let view = `<div class="h-track">${links.join("")}</div>`;
  if (variant === "carousel") {
    return `<section class="h-display h-carousel" id="h-title" aria-label="Harnesses"><div class="h-carousel-row"><div class="h-window"><div class="h-track"><div class="h-sequence">${links.join("")}</div></div></div></div><a id="more-harnesses" class="more-providers" href="${more.target}" aria-label="${builtInHarnesses.length} supported providers. Connect more via ACP"><span class="provider-count" aria-hidden="true">${builtInHarnesses.length}</span> supported providers · More via ACP <span aria-hidden="true">→</span></a></section>`;
  }
  if (variant === "orbit") {
    view = `<div class="h-sky"><div class="h-track">${links.join("")}</div><span class="h-hub" hidden aria-hidden="true"><span>Atlas</span><br><small>workspace</small></span></div>`;
  }
  if (variant === "spotlight") {
    view = spotlightCube(prefix, items);
  }
  return `<section class="h-display h-${variant}" aria-labelledby="h-title"><div class="h-heading"><h2 id="h-title">Explore the harnesses</h2></div>${view}
    <div class="h-foot"><span>3 setup guides · 5 additional harnesses in the Atlas demo</span><a href="${linkTo(prefix, "harnesses")}#acp">Connect an ACP harness ↗</a></div></section>`;
}
