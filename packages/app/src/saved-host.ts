import type { SavedConnection } from "./storage.js";
import type { ConnectionStatus } from "./state/connection-store.js";

/** Shown before the user has typed a daemon address. */
export const BLANK_DAEMON_ENDPOINT = "ws://";

export function connectionDraft(saved: SavedConnection | null): {
  endpoint: string;
  label: string;
} {
  if (!saved) return { endpoint: BLANK_DAEMON_ENDPOINT, label: "" };
  return { endpoint: saved.endpoint, label: saved.label };
}

/** The workspace list opens the saved host again after a drop or a cold start. */
export function reconnectsToSavedHost(
  status: ConnectionStatus,
  saved: SavedConnection | null,
): saved is SavedConnection {
  return (status === "idle" || status === "disconnected") && saved !== null;
}
