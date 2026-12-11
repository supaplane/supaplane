/** Default daemon listen port. The app package cannot import the server config. */
export const DIRECT_DAEMON_WS_PORT = "17687";

/** Example of a computer address on a home network. Not a default endpoint. */
export const DIRECT_CONNECTION_PLACEHOLDER = `ws://192.168.1.10:${DIRECT_DAEMON_WS_PORT}/ws`;

export const DIRECT_CONNECTION_HINT = "WebSocket URL of the daemon on your network";

/**
 * First-launch copy for the direct connection screen.
 * The daemon binds to loopback unless `--host` is set, so a phone cannot use 127.0.0.1.
 */
export function directConnectionLede(): string {
  return [
    "Run the Supaplane daemon on your computer.",
    `It listens on port ${DIRECT_DAEMON_WS_PORT}.`,
    "A phone can reach it after you bind the daemon to the computer's network address, for example supaplane daemon start --host 0.0.0.0, then enter that computer's address.",
    "127.0.0.1 works only on the computer itself.",
  ].join(" ");
}

const TRANSPORT_FAILURES = [
  "WebSocket error connecting to",
  "WebSocket reconnect attempts exhausted",
  "Network request failed",
  "ECONNREFUSED",
  "ENOTFOUND",
  "EHOSTUNREACH",
  "ETIMEDOUT",
  "EAI_AGAIN",
  "getaddrinfo",
] as const;

export type ConnectionFailureKind = "unreachable" | "handshake";

/**
 * Invalid typed address. The field keeps the value; this only explains the retry.
 */
export function invalidAddressRecovery(): string {
  return [
    "Enter a WebSocket address that starts with ws:// or wss://.",
    `Use the computer's network address and port ${DIRECT_DAEMON_WS_PORT}, for example ${DIRECT_CONNECTION_PLACEHOLDER}.`,
    "The address you typed stays in the field. Correct it and connect again.",
  ].join(" ");
}

export function unreachableHostRecovery(): string {
  return [
    "The phone could not open a connection to that address.",
    "Check the daemon is running and bound beyond loopback, for example supaplane daemon start --host 0.0.0.0, and that the address is the computer's network address.",
    "127.0.0.1 works only on the computer itself.",
    "The address stays filled in. Connect again to retry.",
  ].join(" ");
}

export function handshakeFailureRecovery(): string {
  return [
    "The address answered, but it did not complete the Supaplane handshake.",
    "Check the path ends in /ws and that this is the Supaplane daemon, not another server on that port.",
    "The address stays filled in. Connect again to retry.",
  ].join(" ");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isDaemonRejection(error: unknown): boolean {
  if (!(error instanceof Error) || !("code" in error)) return false;
  const { code } = error;
  return typeof code === "string" && code !== "unknown";
}

/** Socket failures stay unreachable. A daemon error frame or a dropped hello is a handshake failure. */
export function connectionFailureKind(error: unknown): ConnectionFailureKind {
  const message = errorMessage(error);
  if (TRANSPORT_FAILURES.some((pattern) => message.includes(pattern))) return "unreachable";
  if (message.includes("hello_ack") || message.includes("Invalid server envelope")) {
    return "handshake";
  }
  if (isDaemonRejection(error)) return "handshake";
  return "unreachable";
}

export function connectionFailureRecovery(error: unknown): string {
  return connectionFailureKind(error) === "handshake"
    ? handshakeFailureRecovery()
    : unreachableHostRecovery();
}

export function isSetupFailureCopy(error: string): boolean {
  return error === unreachableHostRecovery() || error === handshakeFailureRecovery();
}
