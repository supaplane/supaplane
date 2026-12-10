import { Stage } from "./cast/stage.js";
import { PRESETS } from "./cast/params.js";
import { builtInHarnesses } from "./harnesses.js";

const cycleMs = 2480;
const heldPoseMs = 980;
const warmupMs = 450;
const framesPerSecond = 60;
const msPerSecond = 1000;
const maxStepMs = 64;
const reduced = matchMedia("(prefers-reduced-motion: reduce)");

function ease(value) {
  const ratio = Math.max(0, Math.min(1, value));
  return ratio * ratio * (1 + 2 * (1 - ratio));
}

/* oxlint-disable no-magic-numbers -- Authored beats in milliseconds and Cast rig units. */
function collectBeat(time) {
  const rise = ease((time - 250) / 170);
  const stow = ease((time - 1850) / 300);
  const show = rise - stow;
  const crouch = ease(time / 160) * (1 - rise);
  const hop = Math.sin(Math.PI * Math.min(1, Math.max(0, (time - 260) / 370)));
  const landing = ease((time - 560) / 85) - ease((time - 650) / 175);
  const surprised = time > 245 && time < 565;
  const delighted = time >= 565 && time < 1840;
  // The stage solves springs and limb contacts; the same beat drives the torso and face.
  let expression = { eyes: "dot", mouth: "flat" };
  if (surprised) expression = { eyes: "wide", mouth: "o" };
  if (delighted) expression = { eyes: "happy", mouth: "grin" };
  const channels = {
    stretch: -0.16 * crouch + 0.09 * hop - 0.095 * landing,
    lean: 0.085 * crouch - 0.055 * show,
    // oxlint-disable-next-line id-length -- Vertical root channel in the Cast rig.
    y: -34 * hop,
    bob: 4 * crouch,
    llift: 11 * hop,
    rlift: 4 * hop,
    lx: 2.8 * (1 - show),
    ly: 3 * (1 - show) - 2 * hop,
    mouth: surprised ? 0.95 : show * 0.75,
    blush: 0.7 * show,
    brow: crouch * 0.4,
  };
  // oxlint-disable-next-line id-length -- Cast actions return target channels and a face.
  return { hop, show, targets: { T: channels, F: expression } };
}
/* oxlint-enable no-magic-numbers */

export function mountPocketCast(host) {
  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML =
    '<style>svg{width:100%;height:100%;display:block;background:transparent!important}.bg{display:none}</style><svg viewBox="-121 -296 266 308" aria-hidden="true"></svg>';
  const svg = shadow.querySelector("svg");
  const stage = new Stage(svg, { palette: "fold", overlap: "outline", grain: false });
  stage.deco.innerHTML =
    '<ellipse cx="0" cy="2" rx="43" ry="3" style="fill:var(--fold-charcoal-700);stroke:none;opacity:1"/>';
  const ground = stage.deco.querySelector("ellipse");
  const passenger = stage.add(PRESETS.classic, { action: "idle", ground: 0 });
  passenger.el.insertAdjacentHTML(
    "beforeend",
    `<g class="badge"><rect x="-16" y="-30" width="32" height="32" rx="6" fill="var(--fold-paper-white)" stroke="var(--fold-ink)" stroke-width="1.5"/><image x="-11" y="-25" width="22" height="22"/></g>
    <path class="badge-rays" d="M-23 -17l-5 -3m23 -6v-6m23 10 5 -4m3 22 6 1" fill="none" stroke="var(--fold-signal)" stroke-width="2.4" stroke-linecap="round"/>
    <g class="pocket"><path d="M-17 0h34v14q-1 6-16 11Q-16 20-17 15Z" fill="var(--fold-charcoal-800)"/><path d="M-13 4h26" fill="none" stroke="var(--fold-paper-100)" stroke-dasharray="2 2"/></g>`,
  );
  const badge = svg.querySelector(".badge");
  const logo = badge.querySelector("image");
  const rays = svg.querySelector(".badge-rays");
  const pocket = svg.querySelector(".pocket");
  const control = host.parentElement.querySelector("button");
  let playing = !reduced.matches;
  let shown;
  let visible = false;
  let elapsed = reduced.matches ? heldPoseMs : 0;
  let frame = 0;
  let lastFrame;

  let targets;
  passenger.act = { loop: true, fn: () => targets };

  /* oxlint-disable no-magic-numbers -- Timings are milliseconds and distances are in Cast rig units. */
  function draw(delta) {
    const time = elapsed % cycleMs;
    const beat = collectBeat(time);
    const { hop, show } = beat;
    const settle = Math.sin(Math.PI * show);
    targets = beat.targets;
    passenger.step(delta / msPerSecond, elapsed / msPerSecond);
    const pose = passenger.pose();
    const {
      D: deform,
      shoulders: [[lx, ly], [rx, ry]],
    } = pose;
    const [px, py] = deform(25, -50);
    pose.grips = [
      [lx - 22 - 41 * show, ly + 59 - 66 * show - 22 * hop],
      [px + (rx + 30 - px) * show + 24 * settle, py + (ry - 66 - py) * show - 8 * settle],
    ];
    passenger.render(pose, false);
    const [, [handX, handY]] = passenger.handsW;
    badge.setAttribute(
      "transform",
      `translate(${handX} ${handY}) rotate(${-12 + 19 * show}) scale(${0.38 + 0.62 * show})`,
    );
    badge.setAttribute("opacity", String(ease(show / 0.32)));
    pocket.setAttribute("transform", `translate(${px} ${py})`);
    const glint = ease((time - 395) / 90) - ease((time - 660) / 140);
    rays.setAttribute("opacity", String(glint));
    rays.setAttribute(
      "transform",
      `translate(${handX} ${handY - 16}) scale(${0.65 + 0.4 * glint})`,
    );
    ground.setAttribute("rx", String(43 - 12 * hop));
    const id = builtInHarnesses[Math.floor(elapsed / cycleMs) % builtInHarnesses.length].id;
    if (shown !== id) {
      logo.setAttribute("href", new URL(`./harnesses/${id}.svg`, import.meta.url).href);
      shown = id;
    }
  }
  /* oxlint-enable no-magic-numbers */

  function tick(now) {
    if (lastFrame === undefined) lastFrame = now;
    const delta = now - lastFrame;
    if (delta >= msPerSecond / framesPerSecond) {
      const step = Math.min(delta, maxStepMs);
      elapsed += step;
      lastFrame = now;
      draw(step);
    }
    frame = requestAnimationFrame(tick);
  }
  function sync() {
    cancelAnimationFrame(frame);
    lastFrame = undefined;
    control.textContent = playing ? "Pause animation" : "Play animation";
    if (visible && !document.hidden && playing) frame = requestAnimationFrame(tick);
  }
  draw(warmupMs);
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
      elapsed = heldPoseMs;
      draw(warmupMs);
    }
    sync();
  });
}
