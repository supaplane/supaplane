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
