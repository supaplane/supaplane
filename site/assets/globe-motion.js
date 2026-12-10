import { globeFrame } from "./globe.js";

export function mountGlobe(figure) {
  const layers = figure.querySelectorAll("pre");
  const button = figure.querySelector("button");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const compact = matchMedia("(max-width: 34rem)");
  const turnMs = 54000;
  const frameMs = 90;
  let playing = !reduced.matches;
  let visible = false;
  let timer;
  let previous = 0;
  let angle = 0;

  function draw() {
    const density = compact.matches ? "compact" : "regular";
    const frame = globeFrame(angle, density);
    layers.forEach((layer, index) => {
      layer.textContent = frame[index];
    });
  }

  function tick() {
    const now = performance.now();
    angle = (angle + ((now - previous) / turnMs) * Math.PI * 2) % (Math.PI * 2);
    previous = now;
    draw();
    timer = setTimeout(tick, frameMs);
  }

  function sync() {
    clearTimeout(timer);
    button.setAttribute("aria-label", playing ? "Pause globe rotation" : "Play globe rotation");
    button.dataset.playing = String(playing);
    const rotating = visible && playing && !document.hidden;
    figure.dataset.rotating = String(rotating);
    if (rotating) {
      previous = performance.now();
      timer = setTimeout(tick, frameMs);
    }
  }

  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    sync();
  }).observe(figure);
  reduced.addEventListener("change", () => {
    playing = !reduced.matches;
    sync();
  });
  document.addEventListener("visibilitychange", sync);
  button.addEventListener("click", () => {
    playing = !playing;
    sync();
  });
  function resize() {
    figure.dataset.density = compact.matches ? "compact" : "regular";
    draw();
  }
  compact.addEventListener("change", resize);
  if (compact.matches) resize();
  sync();
  button.hidden = false;
}
