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

export function PhoneGallery({ captures }: { captures: string }): ReactElement {
  const stage = useRef<HTMLDivElement>(null);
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
    if (!element || !host || handsOn) return;
    const motion = host.matchMedia("(prefers-reduced-motion: reduce)");
    let timer: number | undefined;
    let visible = false;
    function sync(): void {
      host?.clearInterval(timer);
      if (visible && !motion.matches && !element?.ownerDocument.hidden) {
        timer = host?.setInterval(
          () => setStep((previous) => (previous + 1) % (devices.length * stepsPerDevice)),
          stepMs,
        );
      }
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
      host.clearInterval(timer);
      motion.removeEventListener("change", sync);
      element.ownerDocument.removeEventListener("visibilitychange", sync);
      observer.disconnect();
    };
  }, [handsOn]);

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
      </div>
      {caption}
    </>
  );
}
