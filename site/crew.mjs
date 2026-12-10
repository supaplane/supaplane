import { linkTo } from "./layout.mjs";

const crew = [
  ["claude", "Claude Code", "Trace the empty state", "classic", "beanie", "notes"],
  ["codex", "Codex", "Patch the route label", "tall", "none", "laptop"],
  ["hermes", "Hermes", "Carry the test fixtures", "round", "cap", "files"],
  ["pi", "Pi", "Review the patch", "kid", "shades", "notes"],
  ["grok-build", "Grok Build", "Run the route tests", "bean", "none", "laptop"],
  ["muse", "Muse Code", "Edit the release notes", "classic", "none", "notes"],
  ["antigravity", "Antigravity", "Bundle the assets", "tall", "pilot", "files"],
  ["opencode", "OpenCode", "Check the final diff", "round", "none", "laptop"],
];

export function orbit(prefix) {
  const fullTurn = 360;
  const marks = [...crew.map(([slug]) => slug), "cursor"];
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

function propShape(tool) {
  if (tool === "notes") {
    return '<rect x="-32" y="-35" width="64" height="76" rx="5"/><path d="M-12 -37h24v7h-24zM-20 27h39" />';
  }
  if (tool === "files") {
    return '<path d="M-39 -18v-17h27l6 7h41v12z"/><rect x="-40" y="-21" width="80" height="55" rx="4"/><path d="M-33 27h65"/>';
  }
  return '<rect x="-43" y="-28" width="86" height="54" rx="5"/><path d="M-50 26h100l-9 7h-81z"/>';
}

function bench(prefix, [slug, name, task, body, hat, tool]) {
  return `<li><figure><div class="crew-art" data-body="${body}" data-hat="${hat}" data-tool="${tool}" aria-hidden="true">
    <svg viewBox="-116 -225 232 235" focusable="false" width="232" height="235">
      <g class="workstation"><image class="stand-in" x="-82" y="-204" width="164" height="203" href="${prefix}assets/classic-wave.png"/>
      <svg class="rig" x="-116" y="-225" width="232" height="235" viewBox="-116 -225 232 235"></svg>
      <g class="tool" transform="translate(18 -68)">
        <g fill="#f5f0e8" stroke="#163a5f" stroke-width="3" stroke-linejoin="round">${propShape(tool)}</g>
        <image x="-18" y="-18" width="36" height="36" href="${prefix}assets/harnesses/${slug}.svg"/>
      </g></g>
    </svg>
  </div><figcaption><strong>${name}</strong><span><b aria-hidden="true">[ ]</b> ${task}</span></figcaption></figure></li>`;
}

export function crewSection(prefix) {
  return `<section class="crew-section" id="crew" aria-labelledby="crew-title"><div class="frame">
    <header class="crew-heading"><h2 id="crew-title"><small aria-hidden="true">##</small> A crew at work.</h2>
    <p>One change to the departures board, eight imagined assignments. Supaplane has built-in adapters for Claude Code, Cursor and OpenCode.</p></header>
    <ul class="crew-list">${crew.map((member) => bench(prefix, member)).join("")}</ul>
    <p class="crew-more" id="more-harnesses"><span aria-hidden="true">&gt;</span> <a href="${linkTo(prefix, "architecture")}#providers">Many more harnesses via ACP</a></p>
  </div></section>`;
}
