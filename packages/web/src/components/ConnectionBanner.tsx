interface Props {
  phase: "connecting" | "connected" | "reconnecting" | "offline";
  onSettings: () => void;
}

export function ConnectionBanner({ phase, onSettings }: Props) {
  if (phase === "connected") return null;
  return (
    <div className="connection-banner" role="status">
      <span className="status-dot" />
      <span>
        {phase === "connecting"
          ? "Connecting to your daemon…"
          : phase === "reconnecting"
            ? "Connection lost. Reconnecting - your draft is safe."
            : "Daemon offline. Your draft is safe on this device."}
      </span>
      <button type="button" className="text-button" onClick={onSettings}>
        Connection settings
      </button>
    </div>
  );
}
