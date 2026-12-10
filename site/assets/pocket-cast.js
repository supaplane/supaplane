import { Stage } from "./cast/stage.js";
import { PRESETS } from "./cast/params.js";
import { builtInHarnesses } from "./harnesses.js";

const cycleMs = 4600;
const frameMs = 40;
const msPerSecond = 1000;
const reduced = matchMedia("(prefers-reduced-motion: reduce)");

function ease(value) {
  const ratio = Math.max(0, Math.min(1, value));
  return ratio * ratio * (1 + 2 * (1 - ratio));
}

export function mountPocketCast(host) {
  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML =
    '<style>svg{width:100%;height:100%;display:block;background:transparent!important}.bg{display:none}</style><svg viewBox="-94 -237 218 247" aria-hidden="true"></svg>';
  const svg = shadow.querySelector("svg");
  const stage = new Stage(svg, { palette: "navy", overlap: "outline", grain: false });
  const passenger = stage.add(PRESETS.classic, { action: "idle", ground: 0 });
  passenger.inPlace = true;
  passenger.el.insertAdjacentHTML(
    "beforeend",
    `<g class="badge"><rect x="-16" y="-30" width="32" height="32" rx="6" fill="var(--fold-paper-white)" stroke="var(--fold-passenger-navy)" stroke-width="1.5"/><image x="-11" y="-25" width="22" height="22"/></g>
    <g class="pocket"><path d="M-17 0h34v14q-1 6-16 11Q-16 20-17 15Z" fill="var(--fold-passenger-navy)"/><path d="M-13 4h26" fill="none" stroke="var(--fold-paper-100)" stroke-dasharray="2 2"/></g>`,
  );
  const badge = svg.querySelector(".badge");
  const logo = badge.querySelector("image");
  const pocket = svg.querySelector(".pocket");
  const control = host.parentElement.querySelector("button");
  let playing = !reduced.matches;
  let shown;
  let visible = false;
  let elapsed = 0;
  let frame = 0;
  let lastFrame;

  /* oxlint-disable no-magic-numbers -- Phase landmarks and hand targets compose one pocket gesture in rig coordinates. */
  function draw(delta) {
    const turn = elapsed / cycleMs;
    const phase = turn % 1;
    const tuck = ease((phase - 0.3) / 0.24) - ease((phase - 0.68) / 0.25);
    passenger.step(delta / msPerSecond, elapsed / msPerSecond);
    const pose = passenger.pose();
    const { D: deform } = pose;
    const [px, py] = deform(25, -50);
    const hx = 80 + (px - 80) * tuck + 12 * Math.sin(Math.PI * tuck);
    const hy = -152 + (py + 167) * tuck;
    pose.grips = [undefined, [hx, hy]];
    passenger.lookAt = [hx, hy];
    passenger.render(pose, false);
    const [, [handX, handY]] = passenger.handsW;
    badge.setAttribute(
      "transform",
      `translate(${handX} ${handY}) rotate(${8 - 15 * tuck}) scale(${1 - 0.68 * tuck})`,
    );
    badge.setAttribute("opacity", String(1 - ease((tuck - 0.87) / 0.13)));
    pocket.setAttribute("transform", `translate(${px} ${py})`);
    // Exchange marks while the card is inside the pocket.
    const id = builtInHarnesses[Math.floor(turn + 0.4) % builtInHarnesses.length].id;
    if (shown !== id) {
      logo.setAttribute("href", new URL(`./harnesses/${id}.svg`, import.meta.url).href);
      shown = id;
    }
  }
  /* oxlint-enable no-magic-numbers */

  function tick(now) {
    if (lastFrame === undefined) lastFrame = now;
    const delta = now - lastFrame;
    if (delta >= frameMs) {
      elapsed += delta;
      lastFrame = now;
      draw(delta);
    }
    frame = requestAnimationFrame(tick);
  }
  function sync() {
    cancelAnimationFrame(frame);
    lastFrame = undefined;
    control.textContent = playing ? "Pause animation" : "Play animation";
    if (visible && !document.hidden && playing) frame = requestAnimationFrame(tick);
  }
  draw(0);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    sync();
  }).observe(host);
  document.addEventListener("visibilitychange", sync);
  control.hidden = false;
  control.addEventListener("click", () => {
    playing = !playing;
    sync();
  });
  reduced.addEventListener("change", () => {
    playing = !reduced.matches;
    if (reduced.matches) {
      elapsed = 0;
      draw(0);
    }
    sync();
  });
}
