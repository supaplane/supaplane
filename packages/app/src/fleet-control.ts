/** Fleet actions a coordinator can run against a supervised session. */
export type FleetAction = "steer" | "interrupt" | "stop" | "review";

const ACTION_LABELS: Record<FleetAction, string> = {
  steer: "Steer",
  interrupt: "Interrupt",
  stop: "Stop",
  review: "Review",
};

export const FLEET_OFFLINE_MESSAGE = "Not connected to the daemon.";
export const FLEET_EMPTY_STEER_MESSAGE = "Enter a message to steer this session.";

/** Key identifying one in-flight fleet action for one session. */
export function fleetActionKey(action: FleetAction, sessionId: string): string {
  return `${action}:${sessionId}`;
}

/** Short inline message for a failed fleet action. */
export function fleetErrorMessage(err: unknown, action: FleetAction): string {
  const label = ACTION_LABELS[action];
  const detail = (err instanceof Error ? err.message : String(err ?? "")).trim();
  return detail ? `${label} failed: ${detail}` : `${label} failed.`;
}
