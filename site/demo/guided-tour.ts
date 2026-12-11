// Resolve each cue against the rendered app after the previous interaction.
type Cue = readonly [selector: string, action?: "point" | "click" | "once", skipAfter?: string];
const assignment = '[data-guide="assign"]';
const buildHost = '[data-guide="build-host"]';
const sendPatch = '[data-guide="send-patch"]';
const sendPreview = '[data-guide="send-preview"]';
const scenes: Record<string, readonly Cue[]> = {
  Orchestration: [
    ['[data-guide="compose"]', "click", assignment],
    ['select[aria-label="Implementation"]', "point", assignment],
    [assignment, "once"],
    ['[data-guide="thread"]:last-child', "click"],
    [".conversation-pane .transcript-row:last-child"],
  ],
  Import: [
    ['[data-guide="import-copy"]', "click"],
    [".conversation-pane .transcript-row:last-child"],
  ],
  Subagents: [
    ['[data-guide="compose"]', "click", assignment],
    [assignment, "once"],
    ['[data-guide="thread"]:last-child', "click"],
    [".session-row.selected"],
  ],
  Remote: [['[data-guide="hosts"]', "click", buildHost], [buildHost, "once"], [".host-readout"]],
  "Code review": [
    ['[aria-label="Select line 2"]', "click", sendPatch],
    ['[aria-label="Select line 4"]', "click", sendPatch],
    ['[data-guide="example-patch"]', "click", sendPatch],
    [sendPatch, "once"],
  ],
  "Web preview": [
    ['[data-guide="preview-label"]', "click", sendPreview],
    [".mini-browser h3"],
    [sendPreview, "once"],
  ],
  "Pull requests": [['[data-guide="checks"]', "once"], [".check-list strong"]],
  Plugins: [['[data-guide="audit"]', "once"], ['[role="status"]']],
};
const readingTime = 1550;
const travelTime = 820;
const minimumVisibility = 0.48;

function openingTab(): HTMLElement | undefined {
  const tabs = [...document.querySelectorAll<HTMLElement>('#experience-tabs [role="tab"]')];
  let choices = tabs;
  const key = "supaplane-tour-opening";
  try {
    const previous = sessionStorage.getItem(key);
    const others = tabs.filter((tab) => tab.id !== previous);
    if (others.length) choices = others;
    const tab = choices[Math.floor(Math.random() * choices.length)];
    if (tab) sessionStorage.setItem(key, tab.id);
    return tab;
  } catch {
    // Embedded previews can disallow storage. Random selection still works.
    return tabs[Math.floor(Math.random() * tabs.length)];
  }
}

const cursorArtwork: Record<string, string> = {
  macos:
    '<path d="M2 2l1 20 5-5 4 9 4-2-4-9 7-1Z" fill="#141414" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/>',
  windows:
    '<path d="M2 2v22l5-6 4 9 4-2-4-9h8Z" fill="#fff" stroke="#161616" stroke-width="1.25" stroke-linejoin="round"/>',
  linux:
    '<path d="M2 2l2 20 5-5 5 9 4-2-5-9 8-1Z" fill="#faf8ef" stroke="#242424" stroke-width="1.8" stroke-linejoin="round"/>',
  touch:
    '<circle cx="12" cy="12" r="10" fill="#171717" fill-opacity=".26" stroke="#171717" stroke-width="3"/><circle cx="12" cy="12" r="10" fill="none" stroke="#fff" stroke-width="1.5"/>',
};

function updatePointer(cursor: HTMLElement): void {
  const shape = matchMedia("(pointer: coarse)").matches
    ? "touch"
    : (document.documentElement.dataset.windowPlatform ?? "linux");
  if (cursor.dataset.shape === shape) return;
  cursor.dataset.shape = shape;
  cursor.innerHTML = `<svg viewBox="0 0 24 30" width="24" height="30">${cursorArtwork[shape]}</svg>`;
}

function createPointer(): HTMLSpanElement {
  const cursor = document.createElement("span");
  cursor.className = "guide-pointer";
  cursor.hidden = true;
  cursor.setAttribute("aria-hidden", "true");
  document.body.append(cursor);
  return cursor;
}
function revealTourTab(target: HTMLElement): void {
  const strip = target.closest<HTMLElement>('.tour-strip [role="tablist"]');
  if (!strip) return;
  const bounds = strip.getBoundingClientRect();
  const tab = target.getBoundingClientRect();
  if (tab.right > bounds.right) strip.scrollLeft += Math.ceil(tab.right - bounds.right);
  else if (tab.left < bounds.left) strip.scrollLeft -= Math.ceil(bounds.left - tab.left);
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
  revealTourTab(target);
  updatePointer(cursor);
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
function playback(cursor: HTMLElement): Playback {
  let timer = 0;
  let playing = false;
  const completed = new Set<string>();
  function stop(): void {
    clearTimeout(timer);
    playing = false;
    cursor.hidden = true;
    document.body.append(cursor);
  }
  function visit(tab: HTMLElement, index: number): void {
    const panel = document.getElementById(tab.getAttribute("aria-controls") ?? "");
    const cue = panel?.hasAttribute("data-manual-entry")
      ? undefined
      : scenes[panel?.dataset.chapter ?? ""]?.[index];
    if (!cue) {
      const next = tab.nextElementSibling ?? tab.parentElement?.firstElementChild;
      if (!(next instanceof HTMLButtonElement)) {
        stop();
        return;
      }
      pointAt(cursor, next);
      timer = window.setTimeout(() => {
        cursor.classList.add("guide-click");
        next.click();
        timer = window.setTimeout(() => visit(next, 0), readingTime);
      }, travelTime);
      return;
    }
    const [selector, action = "point", skipAfter] = cue;
    const key = `${tab.id}:${selector}`;
    const skip = completed.has(key) || (skipAfter && completed.has(`${tab.id}:${skipAfter}`));
    const target = skip
      ? null
      : (panel?.querySelector<HTMLElement>(selector) ??
        document.querySelector<HTMLElement>(selector));
    if (!target?.getClientRects().length) {
      timer = window.setTimeout(() => visit(tab, index + 1), 0);
      return;
    }
    pointAt(cursor, target);
    timer = window.setTimeout(() => {
      if (action !== "point" && !target.matches('[disabled], .line-picker [aria-pressed="true"]')) {
        if (action === "once") completed.add(key);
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
    pointAt(cursor, tab);
    timer = window.setTimeout(() => visit(tab, 0), readingTime);
  }
  return { start, stop, isPlaying: (): boolean => playing };
}

export function mountGuidedTour(openInspector: () => void): () => void {
  const cursor = createPointer();
  const tour = playback(cursor);
  const preference = matchMedia("(prefers-reduced-motion: reduce)");
  const frame = window.frameElement;
  const outer = frame?.ownerDocument;
  const events = new AbortController();
  const options = { capture: true, passive: true, signal: events.signal };
  let automatic = true;
  let started = false;
  let visible = false;

  function takeover(event: Event): void {
    if (!event.isTrusted) return;
    automatic = false;
    const target = event.target;
    if (event.type === "input" && target instanceof Element) {
      target.closest<HTMLElement>('[role="tabpanel"]')?.setAttribute("data-manual-entry", "");
    }
    if (tour.isPlaying()) tour.stop();
  }
  function visibility(): void {
    if (document.hidden || !visible || preference.matches) {
      tour.stop();
      return;
    }
    if (automatic && !tour.isPlaying()) {
      tour.start(started ? undefined : openingTab());
      started = true;
    }
  }
  function selectLinkedChapter(focus: boolean): boolean {
    if (!outer) return false;
    const target = outer.getElementById(outer.location.hash.slice(1));
    const chapter = target?.dataset.atlasChapter;
    if (!chapter) return false;
    const panel = [...document.querySelectorAll<HTMLElement>("[data-chapter]")].find(
      (candidate) => candidate.dataset.chapter === chapter,
    );
    const tab = document.getElementById(panel?.getAttribute("aria-labelledby") ?? "");
    if (!tab) return false;
    automatic = false;
    tour.stop();
    tab.click();
    if (focus) {
      revealTourTab(tab);
      tab.focus({ preventScroll: true });
    }
    return true;
  }
  if (!selectLinkedChapter(false)) openInspector();
  outer?.defaultView?.addEventListener("hashchange", () => selectLinkedChapter(true), options);
  // Following the current fragment again does not fire hashchange.
  outer?.addEventListener(
    "click",
    (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      const link = (event.target as Element | null)?.closest?.("a");
      if (link?.getAttribute("href") === outer.location.hash) selectLinkedChapter(true);
    },
    options,
  );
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
  document.addEventListener("visibilitychange", visibility, { signal: events.signal });
  preference.addEventListener("change", visibility, { signal: events.signal });
  return () => {
    tour.stop();
    events.abort();
    observer.disconnect();
    cursor.remove();
  };
}
