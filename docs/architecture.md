# Architecture

Supaplane is a local-first, multi-surface coding-agent workbench. This document describes the package boundaries and the run-time topology.

## Goals

- **Local-first.** All agent CLIs run on the user's machine. The daemon is supervised; the user's shell environment is inherited. No telemetry.
- **Multi-surface.** Desktop, PWA (browser), mobile (Expo / React Native), CLI. All surfaces consume the same daemon over WebSocket.
- **Multi-provider.** OpenCode, Claude Code, Cursor (via ACP) at MVP. Codex, Copilot, Pi/OMP, plus any user-defined ACP agent, post-MVP.
- **Seamless onboarding (planned).** Pair a client by QR code, verify the daemon fingerprint on first use and let both peers connect outbound to a relay.
- **MIT-licensed.** The Paseo daemon is AGPL-3.0 — we mirror its architecture clean-room rather than fork its code.

## Package layout

```
@echohello/protocol   Zod schemas + binary frame codecs. The contract.
                    No deps on other packages.
@echohello/client     WS driver + SupaplaneClient facade.
                    Depends on @echohello/protocol.
@echohello/server     Standalone supervised daemon (Express + ws + Pino).
                    Depends on @echohello/protocol + @echohello/client.
@echohello/cli        Commander CLI over the daemon's WS API.
                    Depends on @echohello/protocol + @echohello/client.
@echohello/web        Vite + React + Tailwind + Pretext renderer.
                    Also serves as the PWA. Depends on @echohello/protocol + @echohello/client.
@echohello/desktop    Desktop shell that spawns and supervises the daemon.
                    Depends on @echohello/server + @echohello/web.
@echohello/app        Expo + React Native mobile renderer.
                    Depends on @echohello/protocol + @echohello/client.
@echohello/relay      (planned) Relay for end-to-end encrypted sessions.
                    Depends on @echohello/protocol.
@echohello/cast       Rigged passenger SVGs and demo playground.
                    No deps on other packages.
```

The dependency direction is strictly downward. Never import backwards — if you find yourself needing to import `@echohello/web` from `@echohello/server`, you have a design problem.

## Run-time topology

The desktop shell supervises the daemon. Each client needs a direct WebSocket connection to the daemon. A phone must be able to reach the daemon address from its own network.

```text
Desktop workbench ─┐
Web / PWA ─────────┤  direct WebSocket
Mobile ────────────┼───────────────────► Daemon ──► Local agent CLIs
CLI ───────────────┘                     │
                                         └────────► Worktrees and project registry
```

The daemon reports `relay: false` in `hello_ack`. The protocol can encode and parse a pairing offer, but that does not establish a connection. See [Onboarding and relay](onboarding-relay.md) for the current handshake and [#159](https://github.com/supaplane/supaplane/issues/159) for the planned encrypted transport.

## Build order

`bun run build` emits Cast, protocol, client, server and CLI in that order. Cast is independent. The other packages follow `protocol -> client -> server -> CLI`; `build:server-deps` is a helper that builds the client and protocol, not a separate package.

The renderers have separate commands. The root build does not bundle web or emit the desktop shell.

| Command                                | Result                                                                                            |
| -------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `bun run build:web`                    | Builds protocol and client, then type-checks and bundles web with Vite.                           |
| `bun run build:desktop`                | Builds server and web, then type-checks the desktop shell.                                        |
| `bun run --cwd packages/desktop build` | Emits the desktop shell and type-checks it. Run after `build:desktop` to prepare server and web.  |
| `bun run build:app`                    | Builds protocol and client, then type-checks the mobile app. It does not produce a native bundle. |

The intended dependency direction is unchanged. Web and app consume client and protocol. Desktop supervises server and hosts web. Cast can build independently of every daemon and renderer package.

## Native desktop direction

The opt-in GPUI workbench lives in `packages/desktop` and connects to the shared daemon through the Bun sidecar and Supaplane client. The [native desktop ADR](adr/0001-native-desktop-workbench-with-gpui.md) records the proposed renderer and release gates.

## Reference

- `docs/onboarding-relay.md` — pairing, QR, relay, settings sync
- `docs/providers.md` — agent runtime integrations
