interface Props {
  state: "idle" | "working";
  size?: number;
  label?: string;
}

export const ACTIVITY_MARK_TOKENS = {
  cream: "var(--fold-passenger-cream)",
  navy: "var(--fold-passenger-navy)",
  ring: "var(--fold-fog)",
  moon: "var(--fold-accent)",
} as const;

const DEFAULT_SIZE = 16;
const STROKE_RATIO = 0.06;
const WORKING_DISC_RATIO = 0.31;
const ORBIT_RATIO = 0.4;
const MOON_RATIO = 0.1;
const MIN_MOON_RADIUS = 1.5;
const EGG_WIDTH_RATIO = 0.78;
const EGG_HEIGHT_RATIO = 0.94;
const EYE_RADIUS_RATIO = 0.07;
const EYE_HEIGHT_RATIO = 0.32;
const EYE_GAP_RATIO = 0.22;
const SMILE_HALF_WIDTH = 1.2;
const SMILE_END_DROP = 2.4;
const SMILE_CONTROL_DROP = 3.6;

/**
 * Small Fold activity mark. Idle is the drawn passenger egg (no arms, so it
 * stays legible at 16px). Eyes blink; working lets the face go and becomes
 * an orbit ring with an amber moon — the egg itself never spins.
 */
export function ActivityMark({ state, size = DEFAULT_SIZE, label }: Props) {
  const title = label ?? (state === "working" ? "Working" : "Idle");
  if (state === "working") {
    const c = size / 2;
    const r = size * WORKING_DISC_RATIO;
    const orbitR = size * ORBIT_RATIO;
    return (
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        role="img"
        aria-label={title}
        className="shrink-0"
      >
        <circle cx={c} cy={c} r={r} fill={ACTIVITY_MARK_TOKENS.cream} />
        <circle
          cx={c}
          cy={c}
          r={orbitR}
          fill="none"
          stroke={ACTIVITY_MARK_TOKENS.ring}
          strokeWidth={Math.max(1, size * STROKE_RATIO)}
          opacity={0.7}
        />
        <g className="fold-orbit-rotor">
          <circle
            cx={c + orbitR}
            cy={c}
            r={Math.max(MIN_MOON_RADIUS, size * MOON_RATIO)}
            fill={ACTIVITY_MARK_TOKENS.moon}
          />
        </g>
      </svg>
    );
  }
  const w = size * EGG_WIDTH_RATIO;
  const h = size * EGG_HEIGHT_RATIO;
  const x = (size - w) / 2;
  const y = size - h;
  const eyeR = Math.max(1, size * EYE_RADIUS_RATIO);
  const eyeY = y + h * EYE_HEIGHT_RATIO;
  const eyeGap = w * EYE_GAP_RATIO;
  const cx = size / 2;
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label={title}
      className="shrink-0"
    >
      <rect x={x} y={y} width={w} height={h} rx={w / 2} fill={ACTIVITY_MARK_TOKENS.cream} />
      <circle
        className="fold-idle-blink"
        cx={cx - eyeGap}
        cy={eyeY}
        r={eyeR}
        fill={ACTIVITY_MARK_TOKENS.navy}
      />
      <circle
        className="fold-idle-blink"
        cx={cx + eyeGap}
        cy={eyeY}
        r={eyeR}
        fill={ACTIVITY_MARK_TOKENS.navy}
      />
      <path
        d={`M ${cx - eyeR * SMILE_HALF_WIDTH} ${eyeY + eyeR * SMILE_END_DROP} Q ${cx} ${eyeY + eyeR * SMILE_CONTROL_DROP} ${cx + eyeR * SMILE_HALF_WIDTH} ${eyeY + eyeR * SMILE_END_DROP}`}
        fill="none"
        stroke={ACTIVITY_MARK_TOKENS.navy}
        strokeWidth={Math.max(1, size * STROKE_RATIO)}
        strokeLinecap="round"
      />
    </svg>
  );
}
