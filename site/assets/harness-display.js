const cycleMs = 4200;
const reduced = matchMedia("(prefers-reduced-motion: reduce)");

function spotlight(display) {
  const controls = display.querySelector(".cube-console");
  const profiles = [...display.querySelectorAll(".cube-profile")];
  const tiles = controls.querySelectorAll("button[data-slot]");
  const faces = [...controls.querySelectorAll(".cube-face")];
  const cube = controls.querySelector(".logo-cube");
  const quarterTurn = 90;
  let turns = 0;
  function select(index) {
    profiles.forEach((profile, slot) => {
      profile.hidden = slot !== index;
    });
    for (const tile of tiles) {
      tile.setAttribute("aria-pressed", String(Number(tile.dataset.slot) === index));
    }
  }
  for (const tile of tiles) {
    const show = () => select(Number(tile.dataset.slot));
    tile.addEventListener("pointerenter", show);
    tile.addEventListener("focus", show);
    tile.addEventListener("click", show);
  }
  for (const button of controls.querySelectorAll("[data-turn]")) {
    button.addEventListener("click", () => {
      turns += Number(button.dataset.turn);
      const side = ((turns % faces.length) + faces.length) % faces.length;
      cube.style.setProperty("--turn", `${-turns * quarterTurn}deg`);
      faces.forEach((face, index) => {
        face.inert = index !== side;
        face.setAttribute("aria-hidden", String(face.inert));
      });
      select(Number(faces[side].querySelector("button").dataset.slot));
    });
  }
  select(0);
  controls.hidden = false;
}

function orbit(display, rail) {
  display.style.setProperty("--origin", String(Math.random()));
  const hub = display.querySelector(".h-hub");
  function caption() {
    const current = rail.querySelector(".h-item:focus") ?? rail.querySelector(".h-item:hover");
    hub.querySelector("span").textContent = current?.querySelector("strong").textContent ?? "Atlas";
    hub.querySelector("small").textContent =
      current?.querySelector("small").textContent ?? "workspace";
  }
  for (const event of ["pointerover", "pointerout", "focusin", "focusout"]) {
    rail.addEventListener(event, () => queueMicrotask(caption));
  }
  const picker = display.querySelector(".orbit-patterns");
  for (const button of picker.querySelectorAll("button")) {
    button.addEventListener("click", () => {
      display.dataset.path = button.dataset.path;
      for (const option of picker.querySelectorAll("button")) {
        option.setAttribute("aria-pressed", String(option === button));
      }
    });
  }
  picker.hidden = false;
  hub.hidden = false;
}

function motion(display) {
  const rail = display.querySelector(".h-track");
  const button = display.querySelector(".h-play");
  const pages = rail.querySelectorAll(".h-page");
  let playing = !reduced.matches;
  let visible = false;
  let hovering = false;
  let timer;
  function index() {
    return Math.round(rail.scrollLeft / (rail.clientWidth || 1));
  }
  function step(direction) {
    const next = (index() + direction + pages.length) % pages.length;
    rail.scrollTo({
      left: next * rail.clientWidth,
      behavior: reduced.matches ? "instant" : "smooth",
    });
  }
  function sync() {
    clearInterval(timer);
    const running =
      visible && playing && !document.hidden && !hovering && !rail.matches(":focus-within");
    display.dataset.running = String(running);
    button.textContent = playing ? "Pause" : "Play";
    button.setAttribute(
      "aria-label",
      `${button.textContent} harness ${pages.length ? "carousel" : "orbit"}`,
    );
    if (running && pages.length) timer = setInterval(() => step(1), cycleMs);
  }
  if (pages.length) {
    const count = display.querySelector(".h-count");
    rail.addEventListener(
      "scroll",
      () => {
        count.textContent = `${index() + 1} / ${pages.length}`;
      },
      { passive: true },
    );
    display.querySelectorAll("[data-step]").forEach((control) =>
      control.addEventListener("click", () => {
        playing = false;
        sync();
        step(Number(control.dataset.step));
      }),
    );
    rail.addEventListener("pointerdown", () => {
      playing = false;
      sync();
    });
  } else {
    orbit(display, rail);
  }
  button.addEventListener("click", () => {
    playing = !playing;
    sync();
  });
  rail.addEventListener("pointerenter", (event) => {
    hovering = event.pointerType === "mouse";
    sync();
  });
  rail.addEventListener("pointerleave", () => {
    hovering = false;
    sync();
  });
  rail.addEventListener("focusin", sync);
  rail.addEventListener("focusout", () => queueMicrotask(sync));
  reduced.addEventListener("change", () => {
    playing = !reduced.matches;
    sync();
  });
  document.addEventListener("visibilitychange", sync);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    sync();
  }).observe(display);
  sync();
  display.querySelector(".h-controls").hidden = false;
}

export function mountHarnessDisplay(display) {
  if (!display) return;
  display.classList.add("enhanced");
  if (display.classList.contains("h-spotlight")) spotlight(display);
  if (display.querySelector(".h-play")) motion(display);
}
