import { PRESETS } from "./cast/params.js";
import { Stage } from "./cast/stage.js";

// Coordinates are in the original Cast rig's passenger-local space.
const faceTurn = 14;
const beatRate = 2.8;
const gripOffset = 11;
const stride = 15;
const degreesPerHalfTurn = 180;
const tapDistance = 4;
const msPerSecond = 1000;
const toolPoses = {
  notes: { width: 31, height: 0.43, turn: -9, action: "think" },
  laptop: { width: 42, height: 0.35, turn: 3, action: "idle" },
  files: { width: 40, height: 0.4, turn: 5, action: "walk" },
};

function mountWorker(host, index) {
  const { body, hat, tool } = host.dataset;
  const root = host.attachShadow({ mode: "open" });
  const scene = host.querySelector("svg");
  root.append(scene);
  const css = document.createElement("style");
  css.textContent =
    "svg{display:block;width:100%;height:100%}.rig{background:transparent!important}.rig>.bg{display:none}";
  root.append(css);
  const stage = new Stage(scene.querySelector(".rig"), {
    palette: "navy",
    grain: false,
    seed: index,
  });
  const pose = toolPoses[tool];
  const direction = index % 2 === 0 ? 1 : -1;
  const passenger = stage.add(
    { ...PRESETS[body], scale: 1, hat, yaw: direction * faceTurn },
    {
      action: pose.action,
      seed: index,
      phase: index,
      ground: 0,
    },
  );
  passenger.inPlace = true;
  const prop = scene.querySelector(".tool");
  const station = scene.querySelector(".workstation");
  scene.querySelector(".stand-in").remove();
  return (time, delta) => {
    passenger.step(delta, time);
    if (tool === "files") {
      const travel = stride * Math.sin(time + index);
      station.setAttribute("transform", `translate(${direction * travel} 0)`);
    }
    const frame = passenger.pose();
    const beat = Math.sin(time * beatRate + index);
    const gripX = direction * (gripOffset + beat * 2);
    const gripY = -passenger.p.h * pose.height + beat * 2;
    const degrees = direction * (pose.turn + 2 * beat);
    const angle = (degrees * Math.PI) / degreesPerHalfTurn;
    // The hand targets rotate with the work, including the alternating tap on the laptop.
    frame.grips = [-1, 1].map((side) => {
      const along = side * pose.width;
      const tap = tool === "laptop" ? side * beat * tapDistance : 0;
      return [gripX + along * Math.cos(angle), gripY + along * Math.sin(angle) + tap];
    });
    passenger.render(frame, false);
    prop.setAttribute("transform", `translate(${gripX} ${gripY}) rotate(${degrees})`);
  };
}

export function mountCrew() {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const duration = 4200;
  const interval = 80;
  const hosts = [...document.querySelectorAll(".crew-art")];
  const workers = new Map();
  const active = new Set();
  let elapsed = 0;
  let previous = 0;
  let timer;

  function draw() {
    const now = performance.now();
    const delta = Math.min(now - previous, interval * 2);
    previous = now;
    elapsed += delta;
    for (const host of active) {
      const worker = workers.get(host);
      worker.age += delta;
      worker.render(elapsed / msPerSecond, delta / msPerSecond);
      if (worker.age >= duration) active.delete(host);
    }
    if (active.size) timer = setTimeout(draw, interval);
  }
  function schedule() {
    clearTimeout(timer);
    if (!active.size || reduced.matches || document.hidden) return;
    previous = performance.now();
    timer = setTimeout(draw, interval);
  }

  const observer = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting) {
        if (!workers.has(target)) {
          const render = mountWorker(target, hosts.indexOf(target));
          workers.set(target, { render, age: 0 });
          render(0, 0);
        }
        if (workers.get(target).age < duration) active.add(target);
      } else {
        active.delete(target);
      }
    }
    schedule();
  });
  for (const host of hosts) observer.observe(host);
  document.addEventListener("visibilitychange", schedule);
  reduced.addEventListener("change", schedule);
}
