import {
  Stage,
  PRESETS,
  JUMP_TIMING,
  jumpBeat,
  ss,
  clamp,
  type Passenger,
  type PresetName,
  type HatName,
  type Targets,
  type Pt,
  type Pose,
  type ActionResult,
} from "../src/index.js";

function element(id: string): HTMLElement {
  const item = document.getElementById(id);
  if (!item) throw new ReferenceError(`Missing motion element ${id}`);
  return item;
}
function stage(id: string): Stage {
  const drawing = document.querySelector<SVGSVGElement>(`#${id}`);
  if (!drawing) throw new ReferenceError(`Missing stage ${id}`);
  return new Stage(drawing, { palette: "fold", grain: false });
}
function rig(
  container: Stage,
  style: PresetName,
  x: number,
  ground: number,
  scale: number,
  hat: HatName,
  yaw: number,
): Passenger {
  return container.add(
    {
      ...PRESETS[style],
      yaw,
      hat,
      legLen: style === "round" ? 44 : 53,
      legW: 19,
      legGap: 48,
      scale,
    },
    { x, ground, phase: x / 53 },
  );
}
const team = stage("team");
const fixer = rig(team, "classic", 103, 126, 0.417, "none", 18);
const tester = rig(team, "round", 337, 126, 0.48, "shades", -18);
const messenger = rig(stage("relay"), "bean", 243, 223, 0.49, "beanie", -20);
const reviewer = rig(stage("review"), "classic", 338, 205, 0.53, "none", -25);

const ramp = (t: number, start: number, end: number): number => ss(start, end, t);
function gate(t: number, start: number, peak: number, release: number, end: number): number {
  return ramp(t, start, peak) - ramp(t, release, end);
}
function move(id: string, x: number, y: number, rest = ""): void {
  element(id).setAttribute("transform", `translate(${x} ${y}) ${rest}`);
}
function alpha(id: string, value: number): void {
  element(id).setAttribute("opacity", String(clamp(value, 0, 1)));
}

const mouths = { happy: "grin", wide: "o", dot: "smile" } as const;
type Hands = (shoulders: [Pt, Pt]) => Pose["grips"];
function actor(
  person: Passenger,
  t: number,
  dt: number,
  expression: "happy" | "wide" | "dot",
  channels: Targets,
  hands: Hands,
  feet: [number, number] = [0, 0],
): void {
  person.act = {
    loop: true,
    label: "Illustration",
    fn: (): ActionResult => ({
      T: { stretch: 0.012 * Math.sin(3 * t + person.phase), ...channels },
      F: {
        eyes: expression,
        mouth: mouths[expression],
      },
    }),
  };
  person.step(dt, t);
  const pose = person.pose();
  const [left, right] = pose.shoulders;
  if (left && right) pose.grips = hands([left, right]) ?? [];
  // The platform supplies the contact plane, even as the torso compresses.
  pose.footrests = feet.map((lift, i) => [
    (i === 0 ? -1 : 1) * (person.p.legGap / 2 + lift * 0.16),
    -person.p.legW / 2 - lift,
  ]);
  person.render(pose, false);
}

// Fold exports durations in milliseconds. The rig clock runs in seconds.
const tokens = getComputedStyle(document.documentElement);
function seconds(key: keyof typeof JUMP_TIMING): number {
  const ms = Number.parseFloat(tokens.getPropertyValue(`--fold-motion-cast-${key}`));
  return ms > 0 ? ms / 1000 : JUMP_TIMING[key];
}
const timing = { crouch: seconds("crouch"), flight: seconds("flight"), settle: seconds("settle") };

function keycap(
  person: Passenger,
  x: number,
  id: string,
  glint: string,
  dir: number,
  t: number,
  dt: number,
): void {
  const lead = 0.45;
  const { crouch: squat, air, land, landing } = jumpBeat(x - lead, timing);
  const press = gate(x, 0.49, 0.71, 0.77, 0.94);
  const cheer = gate(x, 0.68, 0.98, 1.91, 2.23);
  const base = 125 + press * 8 + land * 6;
  person.G = base - 32 * air * person.p.scale;
  move(id, person.X, base + 2);
  alpha(glint, gate(x, 0.78, 0.95, lead + landing, lead + landing + 0.28));
  actor(
    person,
    t,
    dt,
    cheer > 0.5 ? "happy" : "dot",
    {
      bob: 21 * squat + 16 * land + 3 * cheer,
      stretch: 0.055 * air - 0.09 * squat - 0.07 * land + 0.008 * Math.sin(3 * t + dir),
      lx: dir * 2,
      ly: squat * 2,
      lean: dir * (0.075 * squat - 0.03 * cheer),
      blush: cheer * 0.8,
      mouth: 0.7 * cheer,
    },
    (shoulders) =>
      shoulders.map(([sx, sy], i): Pt => {
        const side = i ? 1 : -1,
          wave = side === dir ? cheer : air;
        const angle = 0.24 + 0.08 * Math.sin(t * 3 + dir) + wave * (1.89 + 0.28 * Math.sin(x * 15));
        return [
          sx + side * person.armL * 0.9 * Math.sin(angle),
          sy + person.armL * 0.9 * Math.cos(angle),
        ];
      }),
    [air * 17, air * 9],
  );
}
function worktrees(t: number, dt: number, still: boolean): void {
  const x = still ? 1.78 : (t + 0.95) % 4.4;
  keycap(fixer, x, "fix", "glintA", 1, t, dt);
  keycap(tester, x - 0.32, "test", "glintB", -1, t, dt);
  const push = gate(x, 0.03, 0.22, 0.26, 0.43);
  move("git", 220, 192 + push * 9);
  const power = gate(x, 0.2, 0.67, 3.62, 4);
  alpha("live", power);
  alpha("stem", power);
  element("live").setAttribute("stroke-dasharray", `${270 * power} 280`);
  element("live").setAttribute("stroke-dashoffset", String(-135 + 135 * power));
}
function handoff(t: number, dt: number, still: boolean): void {
  const q = still ? 3.06 : (t + 1.04) % 4.8;
  const send = ramp(q, 0.62, 1.38),
    reply = gate(q, 1.6, 1.81, 4.06, 4.32),
    hello = gate(q, 1.27, 1.6, 2.72, 3.1),
    turn = gate(q, 0.64, 1.3, 3.73, 4.34);
  const tap = gate(q, 0.25, 0.47, 0.53, 0.76),
    catching = gate(q, 1.22, 1.42, 1.51, 1.76);
  const u = send * (1 - send) * 4;
  element("bubble").setAttribute(
    "transform",
    `matrix(${0.866 + 0.24 * u} ${-0.5 + send} 0 ${1 + 0.12 * u} ${150.05 + 205.72 * send} ${
      103 + 20 * send - 78 * u
    })`,
  );
  alpha("bubble", 1 - ramp(q, 4.15, 4.46));
  alpha("source", ramp(q, 0.69, 0.98));
  alpha("ping", gate(q, 1.3, 1.46, 1.66, 1.85));
  alpha("answer", reply);
  move("answer", 0, 6 * (1 - reply));
  const written = ramp(q, 2.52, 2.71);
  alpha("typing", 1 - written);
  alpha("sent", written);
  alpha("synced", gate(q, 2.75, 3.03, 3.9, 4.15));
  for (let i = 0; i < 3; i++) {
    element("typing").children[i]?.setAttribute(
      "cy",
      String(
        106 -
          (still
            ? 0
            : 3 * gate(q, 1.83 + i * 0.14, 1.94 + i * 0.14, 1.97 + i * 0.14, 2.11 + i * 0.14)),
      ),
    );
  }
  const glance = send > 0.16 && send < 0.85 ? "wide" : "dot";
  actor(
    messenger,
    t,
    dt,
    reply > 0.4 ? "happy" : glance,
    {
      yaw: 49 * turn,
      lx: -3 + 6 * turn,
      ly: -3 * u,
      bob: 16 * tap + 13 * catching,
      lean: 0.07 * hello - 0.09 * tap,
      blush: reply * 0.8,
      mouth: reply * 0.9,
    },
    ([[l, m], [r, s]]) => [
      [l - 21 - 38 * tap, m + 61 - 71 * tap],
      [r + 19 + 41 * hello, s + 62 - 79 * hello + hello * 14 * Math.sin(t * 13)],
    ],
    [0, hello * 11],
  );
}
function review(t: number, dt: number, still: boolean): void {
  const z = still ? 2.7 : (t + 1.82) % 4.55,
    open = gate(z, 0.24, 0.8, 3.69, 4.19),
    inspect = gate(z, 0.68, 1.18, 3.28, 3.8),
    done = gate(z, 1.64, 1.92, 3.21, 3.48);
  move("mid", 159, 166 - 23 * open);
  move("front", 159, 158 - 49 * open);
  alpha("added", 0.22 + 0.78 * done);
  alpha("confirm", done);
  alpha("rays", gate(z, 1.86, 2.04, 2.49, 2.8));
  const focus = inspect > 0.5 ? "wide" : "dot";
  actor(
    reviewer,
    t,
    dt,
    done > 0.7 ? "happy" : focus,
    {
      bob: 17 * inspect - 11 * done,
      lean: -0.145 * inspect,
      yaw: -14 * inspect,
      lx: -3,
      ly: 1.9 * inspect,
      mouth: done,
      stretch: -0.055 * inspect + 0.08 * done + 0.01 * Math.cos(3 * t),
    },
    ([[l, m]]) => [[l - 28 - 48 * inspect, m + 64 - 61 * inspect + 26 * done], undefined],
    [0, inspect * 6],
  );
  const [hx, hy] = reviewer.handsW[0] ?? [0, 0];
  move(
    "lens",
    reviewer.X + hx * reviewer.p.scale,
    reviewer.G + hy * reviewer.p.scale,
    `rotate(${-29 + 29 * inspect - 9 * done})`,
  );
}

function conversation(time: number, still: boolean): void {
  const t = still ? 2.7 : (time + 0.86) % 4.45;
  const arrive = gate(t, 0.35, 0.91, 3.88, 4.36);
  move("conversation", 96 + 101 * arrive, 57 - 18 * arrive - 19 * Math.sin(Math.PI * arrive));
  alpha("conversation", 1 - gate(t, 3.65, 3.88, 4.33, 4.45));
  const reply = gate(t, 1.06, 1.28, 3.45, 3.72),
    sent = ramp(t, 1.97, 2.12);
  alpha("response", reply);
  move("response", 0, 8 * (1 - reply));
  alpha("responseText", sent);
  alpha("responseDots", 1 - sent);
  for (let i = 0; i < 3; i++) {
    const hop = gate(t - 0.14 * i, 1.28, 1.39, 1.44, 1.57);
    element("responseDots").children[i]?.setAttribute("transform", `translate(0 ${-4 * hop})`);
  }
  alpha("received", gate(t, 2.18, 2.44, 3.45, 3.7));
}

function edit(time: number, still: boolean): void {
  const q = still ? 2.5 : (time + 1.41) % 4.45;
  const hit = gate(q, 0.26, 0.82, 3.53, 4.25),
    open = gate(q, 0.93, 1.24, 3.41, 3.74),
    down = gate(q, 1.24, 1.72, 2.74, 3.25),
    tap = gate(q, 0.81, 0.92, 0.94, 1.08) + gate(q, 3.26, 3.39, 3.42, 3.55);
  move("detailGroup", 0, 22 * (1 - open));
  alpha("fileRows", open);
  alpha("filePlus", gate(q, 1.16, 1.43, 3.35, 3.58));
  element("arrow").setAttribute("transform", `rotate(${90 * open} 21 30)`);
  move(
    "cursor",
    205 - 72 * hit + 19 * down,
    79 - 25 * hit - 22 * open + 51 * down,
    `scale(${1 - 0.19 * tap})`,
  );
}

function split(time: number, still: boolean): void {
  const v = still ? 2.6 : (time + 0.12) % 4.15;
  move(
    "fork",
    0,
    0,
    `translate(40 58) scale(${1 - 0.07 * gate(v, 0.1, 0.28, 0.33, 0.53)}) translate(-40 -58)`,
  );
  for (let i = 0; i < 2; i++) {
    const h = v - 0.18 * i,
      w = ramp(h, 0.36, 1.06),
      dir = i ? 1 : -1,
      r = gate(h, 0.84, 1.13, 3.22, 3.64);
    const dot = i ? "dotDown" : "dotUp",
      card = i ? "lowTask" : "topTask";
    move(dot, 77 + 69 * w, 58 + dir * 31 * ramp(w, 0.26, 0.64));
    alpha(dot, gate(h, 0.32, 0.4, 0.91, 1.04));
    move(card, (1 - r) * -10, dir * (1 - r) * -6);
    alpha(card, 0.35 + 0.65 * r);
  }
}

function checks(time: number, still: boolean): void {
  const z = still ? 3.1 : (time + 1.55) % 4.82;
  const first = gate(z, 0.84, 1.03, 4.18, 4.48),
    second = gate(z, 2.13, 2.36, 4.18, 4.48);
  for (const [i, val] of [first, second].entries()) {
    const spinner = element(`spinner${i}`);
    spinner.setAttribute("transform", `rotate(${(z * 360 * 6) / 4.82 + i * 120})`);
    alpha(`spinner${i}`, 1 - val);
    alpha(`check${i}`, val);
    element(`check${i}`).setAttribute(
      "transform",
      `scale(${0.83 + 0.17 * val + 0.13 * Math.sin(Math.PI * val)})`,
    );
  }
  const label = `${Math.round(first) + Math.round(second)} / 2`;
  if (element("checks").textContent !== label) element("checks").textContent = label;
  const passed = gate(z, 2.36, 2.63, 3.96, 4.22);
  alpha("pass", passed);
  move(
    "pass",
    203,
    92 + (1 - passed) * 9,
    `scale(${0.8 + 0.2 * passed + 0.14 * Math.sin(Math.PI * passed)})`,
  );
}
const button = document.querySelector("button");
if (!button) throw new ReferenceError("Missing playback button");
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
let playing = false;
let elapsed = 0;
let lastFrame = 0;
let frame = 0;
function draw(dt: number, still: boolean): void {
  worktrees(elapsed, dt, still);
  handoff(elapsed, dt, still);
  review(elapsed, dt, still);
  conversation(elapsed, still);
  edit(elapsed, still);
  split(elapsed, still);
  checks(elapsed, still);
}
function tick(now: number): void {
  const dt = lastFrame ? Math.min((now - lastFrame) / 1000, 0.05) : 1 / 60;
  lastFrame = now;
  elapsed += dt;
  draw(dt, false);
  frame = requestAnimationFrame(tick);
}
function sync(): void {
  cancelAnimationFrame(frame);
  lastFrame = 0;
  if (playing && !document.hidden) frame = requestAnimationFrame(tick);
}
button.addEventListener("click", () => {
  playing = !playing;
  button.textContent = playing ? "Pause motion" : "Play motion";
  sync();
});
document.addEventListener("visibilitychange", sync);
reduced.addEventListener("change", () => {
  if (reduced.matches) {
    playing = false;
    button.textContent = "Play motion";
    sync();
  }
});
// Settle the springs once so the paused frame shows each result.
for (let i = 0; i < 12; i++) draw(1 / 24, true);
