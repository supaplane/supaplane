import { mountHarnessDisplay } from "./harness-display.js";
import { Stage } from "./cast/stage.js";
import { PRESETS } from "./cast/params.js";
import { mountTitle } from "./title-style.js";
import { mountPocketCast } from "./pocket-cast.js";

mountTitle();
mountHarnessDisplay(document.querySelector(".h-display"));
mountPocketCast(document.querySelector(".pocket-cast"));

const host = document.querySelector(".greeter");
const shadow = host.attachShadow({ mode: "open" });
shadow.innerHTML =
  '<style>svg{display:block;width:100%;height:100%;overflow:visible;background:transparent!important}.bg{display:none}</style><svg viewBox="-98 -230 196 240" aria-hidden="true"></svg>';
const stage = new Stage(shadow.querySelector("svg"), {
  palette: "navy",
  overlap: "outline",
  grain: false,
});
const passenger = stage.add(PRESETS.classic, { action: "idle", ground: 0 });
passenger.inPlace = true;

/* oxlint-disable no-magic-numbers -- Seat and hand anchors are coordinates in the Cast rig. */
const feet = [
  [-4, 3],
  [36, -4],
];
const hands = [
  [-52, -40],
  [52, -40],
];
/* oxlint-enable no-magic-numbers */
const waveMs = 2200;
const cooldownMs = 12500;
const gazeMs = 500;
const msPerSecond = 1000;
const frameMs = 40;
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
let visible = false;
let frame = 0;
let lastFrame = 0;
let lastWave = -cooldownMs;
let animateUntil = 0;

function draw(dt, time) {
  passenger.step(dt, time);
  const pose = passenger.pose();
  pose.footrests = feet;
  pose.grips = passenger.waveSide < 0 ? [undefined, hands[1]] : [hands[0], undefined];
  passenger.render(pose, false);
}

function tick(now) {
  frame = 0;
  if (!visible || reduced.matches || document.hidden) return;
  if (now - lastFrame >= frameMs) {
    draw(Math.min(now - lastFrame, frameMs) / msPerSecond, now / msPerSecond);
    lastFrame = now;
  }
  if (now < animateUntil) frame = requestAnimationFrame(tick);
}

function animate(point) {
  if (!visible || reduced.matches || document.hidden) return;
  const now = performance.now();
  if (point) passenger.lookAt = stage.toLocal(point);
  if (now - lastWave >= cooldownMs) {
    passenger.play("wave", { then: "idle" });
    lastWave = now;
    animateUntil = now + waveMs;
  }
  animateUntil = Math.max(animateUntil, now + gazeMs);
  if (!frame) frame = requestAnimationFrame(tick);
}

draw(0, 0);
new IntersectionObserver(([entry]) => {
  visible = entry.isIntersecting;
  if (visible) animate();
}).observe(host);
reduced.addEventListener("change", () => {
  passenger.lookAt = null;
  passenger.play("idle");
  draw(0, 0);
});

document.addEventListener(
  "pointermove",
  (event) => {
    if (event.pointerType !== "touch") animate(event);
  },
  { passive: true },
);

const iframe = document.querySelector(".live-workbench");
function showWorkbench() {
  const page = iframe.contentDocument;
  const root = page?.getElementById("root");
  if (!root || iframe.parentElement.classList.contains("workbench-ready")) return;
  function reveal() {
    iframe.parentElement.classList.add("workbench-ready");
    for (const link of document.querySelectorAll("[data-chapter-link]")) {
      link.addEventListener("click", (event) => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        const tab = [...page.querySelectorAll("#experience-tabs [role=tab]")].find(
          (item) => item.textContent === link.dataset.chapterLink,
        );
        tab?.click();
        tab?.focus({ preventScroll: true });
      });
    }
    page.addEventListener(
      "pointermove",
      (event) => {
        if (!visible || event.pointerType === "touch") return;
        const { left, top } = iframe.getBoundingClientRect();
        animate({ clientX: left + event.clientX, clientY: top + event.clientY });
      },
      { passive: true },
    );
  }
  if (root.hasAttribute("data-demo-ready")) {
    reveal();
    return;
  }
  const observer = new MutationObserver(() => {
    if (root.hasAttribute("data-demo-ready")) {
      observer.disconnect();
      reveal();
    }
  });
  observer.observe(root, { attributes: true, attributeFilter: ["data-demo-ready"] });
}

iframe.addEventListener("load", showWorkbench);
showWorkbench();
