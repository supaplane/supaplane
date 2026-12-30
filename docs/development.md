# Development

How to work on Supaplane day-to-day.

## Toolchain

```bash
mise install      # installs node 22.23 + bun 1.4.5
bun install       # installs all workspace deps
```

Both are pinned in `mise.toml`. Use `mise run <task>` for the convenience wrappers, or `bun run <script>` directly from the root.

Bun 1.4.0 is the floor. On Bun 1.3.x a `node:http` server never runs its `close()` callback once the server has closed an established WebSocket, so `daemon.stop()` hangs after a rejected handshake. That is the `node:http` form of [oven-sh/bun#36223](https://github.com/oven-sh/bun/issues/36223), filed as [oven-sh/bun#50092](https://github.com/oven-sh/bun/issues/50092) and fixed in 1.4.0. `packages/server/src/server/daemon-e2e/envelope-validation.test.ts` covers the shutdown, and CI runs that file under `bun test`, so a pin below the floor fails the build.

## Build

```bash
# Emit cast, protocol, client, server and CLI
bun run build

# Build protocol + client, then type-check and bundle web
bun run build:web

# Build server + web, then type-check the Electron shell
bun run build:desktop

# Emit and type-check the Electron shell after its dependencies are built
bun run --cwd packages/desktop build

# Build protocol + client, then type-check the mobile app (no native bundle)
bun run build:app

# Just protocol + client (fast iteration on the wire types)
bun run build:client

# Watch a single package
bun run watch:server
```

## Type-check

```bash
bun run typecheck
```

Checks Cast, protocol, client, server, CLI and web. It uses `@typescript/native-preview` (tsgo) except for the server, which uses `tsc`. CI runs `bun run build` first so workspace imports resolve to emitted packages.

Desktop and app are checked separately by `bun run build:desktop` and `bun run build:app`. The root build and type-check commands do not cover those renderers.

## Lint + format

```bash
bun run lint         # oxlint
bun run lint-fix     # auto-fix
bun run format       # oxfmt write
bun run format-check # CI check (no write)
mise run fmt-check   # wrapper for bun run format-check
```

Lefthook (`lefthook.yml`) runs formatting, lint and type-check hooks for matching staged files. CI also checks lint and formatting.

## Test

```bash
bun run test         # Vitest suite used by CI, including workflow tests
bun run knip         # dead-code detection
```

`bun test` invokes Bun's own test runner. The required `all checks pass` status gates both the full Bun run and `bun run test` (Vitest), which includes the workflow tests under `.github/`. CI also runs the focused daemon envelope tests under Bun to cover runtime-specific behaviour such as WebSocket shutdown. Lefthook runs Vitest and Knip before pushes.

## Dev loops

```bash
# Run the daemon in dev mode (auto-reload on src/ changes)
mise run dev

# Run the daemon without watch
mise run dev-daemon

# Run the web renderer (Vite HMR on http://127.0.0.1:5179)
mise run dev-web

# Run the desktop shell (Electron + the running daemon)
mise run dev-desktop

# All three concurrently
mise run dev-all
```

Run `bun run build` once before starting a dev loop so the workspace dependencies are emitted. The dev commands then run each surface from its own workspace.

In development, Electron opens the same Vite URL as the browser. Vite proxies `/api` and `/ws` to the standalone daemon at `http://127.0.0.1:17687` by default. Set `VITE_PORT` or `SUPAPLANE_WEB_PORT` to change the renderer port for both. In a packaged desktop build, the embedded daemon serves the built renderer and its API on the same origin. Default ports avoid conflicts with Paseo (6767), Vite default (5173), Metro/Expo (8081, 19000), and other well-known dev tools.

### Desktop workbench

The packaged app authenticates to its embedded daemon automatically. To exercise scheduled tasks in development, give the daemon and Electron the same `SUPAPLANE_AUTH_TOKEN` in their process environments. Keep it out of Vite client variables and source control. An unauthenticated daemon rejects schedule reads and writes. Browser WebSocket connections must use the same origin as the daemon or its Vite proxy.

The first terminal or editor action asks for native approval for that workspace directory. Approval expires on window reload or close. Hiding the drawer keeps its shells alive; closing all terminals ends them. **Insert text** places text in the active terminal without sending Enter.

Run `bun run --cwd packages/desktop test` for native tool and PTY lifecycle coverage.

Search keeps a local plaintext index of prompts and assistant text in `transcript-history.jsonl` under the daemon home. It retains up to 2,000 messages or 2 MiB, with up to 8,192 characters per message. Anyone connected to that daemon can search retained text, including archived conversations. Set `SUPAPLANE_TRANSCRIPT_HISTORY=0` before starting the daemon to disable reading and writing the index. To clear existing history, stop the daemon and remove that file. Unauthenticated listeners outside loopback disable this index automatically.

## Fold Storybook

```bash
bun run --cwd packages/web storybook        # http://127.0.0.1:6006
bun run --cwd packages/web build-storybook  # packages/web/storybook-static/
```

Open **Fold / Start here** for usage guidance, **Fold / Foundations** for the theme tokens and **Fold / Cast / Playground** for the interactive passenger rig. Both Storybook commands bundle the same Cast playground used by its standalone dev server. The component stories use sample props and run without a Supaplane daemon.

## Day-to-day workflow

1. Make a change in a package (e.g. `packages/server/src/handshake.ts`).
2. `bun run watch:server` for type-check feedback.
3. Run the daemon with `mise run dev`; `--watch` reloads on save.
4. Run tests in that package from the root with `bun run test packages/server`.
5. Commit. Lefthook runs format + lint + typecheck on staged files.

## Releases

The CalVer Release workflow checks `main` each day at 03:17 UTC. It publishes a `YYYY.MM.DD-nightly` GitHub prerelease when there are commits since the previous nightly. GitHub keeps the stable release marked as Latest.

To publish stable, open **Actions → CalVer Release → Run workflow**, select `main`, and run it. The workflow publishes a `YYYY.MM.DD` release. It skips commits already covered by the latest stable release and skips publishing if today's UTC date tag already exists.

GitHub generates the stable changelog from the previous stable tag through the commit being released. That range includes changes shipped in every intervening nightly.

## Adding a new package

1. `mkdir packages/foo`
2. Add `package.json` (private, `"type": "module"`).
3. Add `tsconfig.json` extending `../../tsconfig.base.json`, with references to the packages it depends on.
4. Add `tsconfig.typecheck.json` with `"noEmit": true`.
5. Add `src/index.ts` as the entry.
6. Add `packages/foo` to the root `package.json` `workspaces` array (auto-picked-up by Bun glob, but explicit is clearer).
7. Add `docs/<concern>.md` describing the package.

## Adding a new provider

1. Create `packages/server/src/server/agent/providers/<id>/agent.ts` implementing `AgentClient`.
2. Register in `packages/server/src/server/agent/provider-registry.ts`'s `PROVIDER_CLIENT_FACTORIES` map.
3. Add the provider id to `BUILTIN_PROVIDER_IDS` in `packages/protocol/src/provider-manifest.ts`.
4. Declare default modes/models in `packages/protocol/src/provider-manifest.ts`.
5. Add a `getDiagnostic()` probe so the onboarding wizard can show status.
6. Document in `docs/providers.md`.

## Reference

- `AGENTS.md` — operating manual for AI agents
- `docs/architecture.md`
- `docs/onboarding-relay.md`
- `docs/providers.md`
