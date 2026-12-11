import { useEffect, useRef, useState, type ReactElement } from "react";
import { Phone } from "./phone.js";
import { reviewSessionId } from "./route-label-review.js";

const devices = [
  {
    id: "iphone",
    name: "iPhone",
    session: reviewSessionId,
    image: "ios-sessions",
  },
  {
    id: "android",
    name: "Android",
    session: "routes",
    image: "ios-conversation",
  },
  {
    id: "duo",
    name: "Duo",
    session: "interviews",
    image: "ios-connect",
  },
  {
    id: "samsung",
    name: "Samsung",
    session: "codes",
    image: "ios-conversation",
  },
] as const;
const stepMs = 3200;
const tapLeadMs = 360;
const minimumVisibility = 0.35;
const stepsPerDevice = 3;

function openingStep(): number {
  const agent = navigator.userAgent;
  let id = "iphone";
  if (/Surface Duo/i.test(agent)) id = "duo";
  else if (/SamsungBrowser|SM-[A-Z0-9]/i.test(agent)) id = "samsung";
  else if (/Android|Linux/i.test(agent)) id = "android";
  else if (/Windows/i.test(agent)) id = "duo";
  return devices.findIndex((device) => device.id === id) * stepsPerDevice;
}

interface HandsetProps {
  device: (typeof devices)[number];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  phase: number;
  touring: boolean;
}

function renderHandset({
  device,
  selectedId,
  onSelect,
  phase,
  touring,
}: HandsetProps): ReactElement {
  const hingePane = device.id === "duo" && (
    <nav className="duo-pane" aria-label="Sample sessions">
      <small>Atlas</small>
      <button
        type="button"
        aria-pressed={selectedId === reviewSessionId}
        onClick={() => onSelect(reviewSessionId)}
      >
        Review
      </button>
      <button
        type="button"
        aria-pressed={selectedId === "routes"}
        onClick={() => onSelect("routes")}
      >
        Routes
      </button>
      <small>Studio</small>
      <button
        type="button"
        aria-pressed={selectedId === "interviews"}
        onClick={() => onSelect("interviews")}
      >
        Notes
      </button>
    </nav>
  );
  const screen = (
    <div className="phone-screen">
      <Phone selectedId={selectedId} onSelect={onSelect} inspect={phase === 2} touring={touring} />
    </div>
  );
  return (
    <div className={`phone-frame shell-${device.id}`} data-theme="dark">
      <div className="phone-system-bar" aria-hidden="true" />
      {hingePane}
      {screen}
    </div>
  );
}

function showTap(stage: HTMLElement, tap: HTMLElement, selector: string): void {
  const target = stage.querySelector<HTMLElement>(selector);
  if (!target) return;
  const scrollport = target.closest<HTMLElement>(".phone-list, .phone-messages");
  if (!scrollport) return;
  const viewport = scrollport.getBoundingClientRect();
  const box = target.getBoundingClientRect();
  if (box.bottom > viewport.bottom) scrollport.scrollTop += box.bottom - viewport.bottom;
  const position = target.getBoundingClientRect();
  const bounds = stage.getBoundingClientRect();
  const left = position.left + position.width / 2 - bounds.left;
  const top = position.top + position.height / 2 - bounds.top;
  tap.style.translate = `${left}px ${top}px`;
  tap.hidden = false;
}

export function PhoneGallery({ captures }: { captures: string }): ReactElement {
  const stage = useRef<HTMLDivElement>(null);
  const tap = useRef<HTMLSpanElement>(null);
  const [step, setStep] = useState(openingStep);
  const [handsOn, setHandsOn] = useState(false);
  const [manualId, setManualId] = useState<string | null | undefined>();
  const index = Math.floor(step / stepsPerDevice);
  const phase = step % stepsPerDevice;
  const device = devices[index] ?? devices[0];

  const previewId = phase === 0 ? null : device.session;
  const selectedId = manualId === undefined ? previewId : manualId;

  useEffect(() => {
    const element = stage.current;
    const host = element?.ownerDocument.defaultView;
    const marker = tap.current;
    if (!element || !host || !marker || handsOn) return;
    const motion = host.matchMedia("(prefers-reduced-motion: reduce)");
    let timer: number | undefined;
    let tapTimer: number | undefined;
    let visible = false;
    const owner = element.ownerDocument;
    function clearTimers(): void {
      host?.clearTimeout(timer);
      host?.clearTimeout(tapTimer);
      if (marker) marker.hidden = true;
    }
    function sync(): void {
      clearTimers();
      if (!visible || motion.matches || owner.hidden) return;
      const target = phase === 0 ? `[data-session="${device.session}"]` : ".phone-messages summary";
      if (phase < stepsPerDevice - 1) {
        tapTimer = host?.setTimeout(() => {
          if (element && marker) showTap(element, marker, target);
        }, stepMs - tapLeadMs);
      }
      timer = host?.setTimeout(
        () => setStep((previous) => (previous + 1) % (devices.length * stepsPerDevice)),
        stepMs,
      );
    }
    const observer = new host.IntersectionObserver(
      ([entry]) => {
        visible = (entry?.intersectionRatio ?? 0) >= minimumVisibility;
        sync();
      },
      { threshold: minimumVisibility },
    );
    observer.observe(element);
    motion.addEventListener("change", sync);
    element.ownerDocument.addEventListener("visibilitychange", sync);
    return (): void => {
      clearTimers();
      motion.removeEventListener("change", sync);
      element.ownerDocument.removeEventListener("visibilitychange", sync);
      observer.disconnect();
    };
  }, [device.session, handsOn, phase]);

  function neighbour(offset: number): ReactElement {
    const other = devices[(index + offset + devices.length) % devices.length] ?? devices[0];
    return (
      <div
        key={other.id + offset}
        aria-hidden="true"
        className={`phone-wing ${offset < 0 ? "wing-left" : "wing-right"} shell-${other.id}`}
      >
        <img src={`${captures}${other.image}.webp`} alt="" />
      </div>
    );
  }
  const takeOver = (): void => setHandsOn(true);
  const buttons = devices.map((item, position) => (
    <button
      key={item.id}
      type="button"
      aria-pressed={position === index}
      onClick={() => {
        takeOver();
        setStep(position * stepsPerDevice + 1);
      }}
    >
      {item.name}
    </button>
  ));
  const caption = (
    <figcaption>
      <div
        className="phone-devices"
        onFocusCapture={takeOver}
        role="group"
        aria-label="Device layout"
      >
        {buttons}
      </div>
    </figcaption>
  );
  return (
    <>
      <div
        ref={stage}
        className="phone-stage"
        data-device={device.id}
        onFocusCapture={takeOver}
        onPointerDownCapture={takeOver}
        onWheelCapture={takeOver}
        onKeyDownCapture={takeOver}
      >
        {neighbour(-1)}
        {neighbour(1)}
        {renderHandset({ device, selectedId, onSelect: setManualId, phase, touring: !handsOn })}
        <span ref={tap} className="phone-tap" aria-hidden="true" hidden />
      </div>
      {caption}
    </>
  );
}
