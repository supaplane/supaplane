import { globeFrame } from "./globe.js";

function placeStars(field) {
  const columns = 7;
  const rows = 4;
  const percent = 100;
  const minSeconds = 4;
  const rangeSeconds = 5;
  for (let cell = 0; cell < columns * rows; cell += 1) {
    const star = document.createElement("i");
    star.style.left = `${(((cell % columns) + Math.random()) / columns) * percent}%`;
    star.style.top = `${((Math.floor(cell / columns) + Math.random()) / rows) * percent}%`;
    star.style.animationDelay = `${-Math.random() * (minSeconds + rangeSeconds)}s`;
    star.style.animationDuration = `${minSeconds + Math.random() * rangeSeconds}s`;
    field.append(star);
  }
}
export function mountGlobe(figure, setTitlePlaying) {
  placeStars(figure.querySelector(".star-field"));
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
    button.setAttribute("aria-label", playing ? "Pause hero motion" : "Play hero motion");
    button.dataset.playing = String(playing);
    const rotating = visible && playing && !document.hidden;
    setTitlePlaying(playing);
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
