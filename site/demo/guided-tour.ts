// Resolve each cue against the rendered app after the previous interaction.
type Cue = readonly [selector: string, click?: boolean];
const scenes: Record<string, readonly Cue[]> = {
  Orchestration: [
    ['[data-guide="compose"]', true],
    ['select[aria-label="Implementation"]'],
    ['[data-guide="assign"]', true],
    ['[data-guide="thread"]:last-child', true],
    [".conversation-pane .transcript-row:last-child"],
  ],
  Import: [['[data-guide="import-copy"]', true], [".conversation-pane .transcript-row:last-child"]],
  Subagents: [
    ['[data-guide="compose"]', true],
    ['[data-guide="assign"]', true],
    [".session-row.selected"],
  ],
  Remote: [['[data-guide="hosts"]', true], ['[data-guide="build-host"]', true], [".host-readout"]],
  "Code review": [
    ['[aria-label="Select line 2"]', true],
    ['[aria-label="Select line 4"]', true],
    ['[data-guide="example-patch"]', true],
    ['[data-guide="send-patch"]', true],
  ],
  "Web preview": [
    ['[data-guide="preview-label"]', true],
    [".mini-browser h3"],
    ['[data-guide="send-preview"]', true],
  ],
  "Pull requests": [['[data-guide="checks"]', true], [".check-list strong"]],
  Plugins: [['[data-guide="audit"]', true], ['[role="status"]']],
};
const readingTime = 1550;
const travelTime = 820;
const minimumVisibility = 0.48;

function createPointer(): HTMLSpanElement {
  const cursor = document.createElement("span");
  cursor.className = "guide-pointer";
  cursor.hidden = true;
  cursor.setAttribute("aria-hidden", "true");
  cursor.innerHTML =
    '<svg viewBox="0 0 24 30" width="24" height="30"><path d="M2 2 21 17l-9 1-4 9z" fill="#faf8ef" stroke="#181714" stroke-width="1.8" stroke-linejoin="round"/></svg>';
  document.body.append(cursor);
  return cursor;
}
function pointAt(cursor: HTMLElement, target: HTMLElement): void {
  const popover = target.closest<HTMLElement>(":popover-open");
  const layer = popover ?? document.body;
  if (cursor.parentElement !== layer) layer.append(cursor);
  const inspector = target.closest<HTMLElement>("#experience-inspector");
  if (inspector && !popover) {
    const bounds = inspector.getBoundingClientRect();
    const box = target.getBoundingClientRect();
    if (box.bottom > bounds.bottom || box.top < bounds.top) {
      inspector.scrollTop += box.top - bounds.top - inspector.clientHeight / 2;
    }
  }
  const strip = target.closest<HTMLElement>('.tour-strip [role="tablist"]');
  if (strip) {
    const bounds = strip.getBoundingClientRect();
    const tab = target.getBoundingClientRect();
    if (tab.right > bounds.right) strip.scrollLeft += tab.right - bounds.right;
    if (tab.left < bounds.left) strip.scrollLeft -= bounds.left - tab.left;
  }
  const box = target.getBoundingClientRect();
  cursor.hidden = false;
  cursor.classList.remove("guide-click");
  cursor.style.transform = `translate3d(${box.left + box.width / 2}px,${box.top + box.height / 2}px,0)`;
}

interface Playback {
  start(tab?: HTMLElement | null): void;
  stop(): void;
  isPlaying(): boolean;
}
function playback(play: HTMLButtonElement, cursor: HTMLElement): Playback {
  let timer = 0;
  let playing = false;
  function stop(): void {
    clearTimeout(timer);
    playing = false;
    cursor.hidden = true;
    document.body.append(cursor);
    play.textContent = "Play tour";
  }
  function visit(tab: HTMLElement, index: number): void {
    const panel = document.getElementById(tab.getAttribute("aria-controls") ?? "");
    const cue = panel?.hasAttribute("data-manual-entry")
      ? undefined
      : scenes[panel?.dataset.chapter ?? ""]?.[index];
    if (!cue) {
      const next = tab.nextElementSibling;
      if (!(next instanceof HTMLButtonElement)) {
        stop();
        return;
      }
      pointAt(cursor, next);
      timer = window.setTimeout(() => {
        next.click();
        timer = window.setTimeout(() => visit(next, 0), readingTime);
      }, travelTime);
      return;
    }
    const target =
      panel?.querySelector<HTMLElement>(cue[0]) ?? document.querySelector<HTMLElement>(cue[0]);
    if (!target?.getClientRects().length) {
      timer = window.setTimeout(() => visit(tab, index + 1), 0);
      return;
    }
    pointAt(cursor, target);
    timer = window.setTimeout(() => {
      if (cue[1] && !target.matches('[disabled], .line-picker [aria-pressed="true"]')) {
        cursor.classList.add("guide-click");
        target.click();
      }
      timer = window.setTimeout(() => visit(tab, index + 1), readingTime);
    }, travelTime);
  }
  function start(
    tab = document.querySelector<HTMLElement>('#experience-tabs [aria-selected="true"]'),
  ): void {
    stop();
    if (!tab) return;
    document.querySelector<HTMLElement>("#experience-inspector :popover-open")?.hidePopover();
    tab.click();
    playing = true;
    play.textContent = "Stop tour";
    const origin = document.querySelector<HTMLElement>(".conversation-pane");
    if (origin) pointAt(cursor, origin);
    timer = window.setTimeout(() => visit(tab, 0), readingTime);
  }
  return { start, stop, isPlaying: (): boolean => playing };
}

export function mountGuidedTour(play: HTMLButtonElement): () => void {
  const cursor = createPointer();
  const tour = playback(play, cursor);
  const preference = matchMedia("(prefers-reduced-motion: reduce)");
  const wide = matchMedia("(min-width:800px)");
  const frame = window.frameElement;
  const outer = frame?.ownerDocument;
  const events = new AbortController();
  const options = { capture: true, passive: true, signal: events.signal };
  let automatic = true;
  let handsOn = false;
  let visible = false;

  function takeover(event: Event): void {
    if (!event.isTrusted || event.composedPath().includes(play)) return;
    automatic = false;
    const target = event.target;
    if (!(target instanceof Element) || !target.closest("#experience-tabs")) handsOn = true;
    if (event.type === "input" && target instanceof Element) {
      target.closest<HTMLElement>('[role="tabpanel"]')?.setAttribute("data-manual-entry", "");
    }
    if (tour.isPlaying()) tour.stop();
  }
  function visibility(): void {
    if (document.hidden || !visible) {
      tour.stop();
      return;
    }
    if (automatic && !preference.matches && wide.matches) {
      automatic = false;
      tour.start();
    }
  }
  const Observer = outer?.defaultView?.IntersectionObserver ?? IntersectionObserver;
  const observer = new Observer(
    ([entry]) => {
      visible = Boolean(entry && entry.intersectionRatio >= minimumVisibility);
      visibility();
    },
    { threshold: [0, minimumVisibility] },
  );
  observer.observe(frame ?? document.documentElement);
  for (const name of ["pointerdown", "keydown", "wheel", "input"]) {
    document.addEventListener(name, takeover, options);
    outer?.getElementById("iphone-app")?.addEventListener(name, takeover, options);
  }
  play.addEventListener(
    "click",
    () => {
      automatic = false;
      if (tour.isPlaying()) tour.stop();
      else tour.start();
    },
    { signal: events.signal },
  );
  document.getElementById("experience-tabs")?.addEventListener(
    "click",
    (event) => {
      const tab =
        event.target instanceof Element ? event.target.closest<HTMLElement>('[role="tab"]') : null;
      if (
        event.isTrusted &&
        event.detail > 0 &&
        tab &&
        !handsOn &&
        wide.matches &&
        !preference.matches
      ) {
        tour.start(tab);
      }
    },
    { signal: events.signal },
  );
  document.addEventListener("visibilitychange", visibility, { signal: events.signal });
  preference.addEventListener(
    "change",
    () => {
      if (preference.matches) tour.stop();
    },
    { signal: events.signal },
  );
  return () => {
    tour.stop();
    events.abort();
    observer.disconnect();
    cursor.remove();
  };
}
