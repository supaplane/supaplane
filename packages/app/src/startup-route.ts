import type { ConnectionStatus } from "./state/connection-store.js";

export type StartupHref = "/connect" | "/sessions";

const SESSION_STATUSES = new Set<ConnectionStatus>(["connected", "connecting", "reconnecting"]);

export function startupHref(status: ConnectionStatus): StartupHref {
  return SESSION_STATUSES.has(status) ? "/sessions" : "/connect";
}

function normalizePath(pathname: string): string {
  const path = pathname.split("?")[0] ?? "/";
  if (path.length > 1 && path.endsWith("/")) return path.slice(0, -1);
  return path || "/";
}

/**
 * Where to send the current screen once the root navigator is mounted.
 * Entry and the connection form go to the workspace list while a session is
 * opening. A dropped connection leaves every other screen. A live session,
 * the workspace list, and the chat sheet stay put while the socket is up.
 */
export function redirectHref(pathname: string, status: ConnectionStatus): StartupHref | null {
  const path = normalizePath(pathname);
  const destination = startupHref(status);
  if (destination === "/sessions") {
    if (path === "/" || path === "/index" || path === "/connect") return "/sessions";
    return null;
  }
  if (path === "/connect") return null;
  return "/connect";
}

export function navigationTarget(
  pathname: string,
  status: ConnectionStatus,
  isReady: boolean,
): StartupHref | null {
  if (!isReady) return null;
  return redirectHref(pathname, status);
}
