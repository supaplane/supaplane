# Supaplane GPUI desktop

This opt-in macOS renderer ports the Electron workbench’s Fold layout to GPUI. It uses the shared Fold colour tokens and brand assets for the titlebar, workspace sidebar, tabbed conversation, composer, and session inspector. The native surfaces use Inter and JetBrains Mono when installed. A small Bun process uses the existing Supaplane client to connect to the local daemon. Each session keeps its transcript, draft, and scroll position while you switch tabs. The preview opens in Work mode. Chat is a visual placeholder.

Select **Changes** in the inspector to open Pierre Trees and the shared Pierre `DiffView` in an embedded WKWebView. Search or select the files reported by the selected session to review the latest edit for each file. The **Light** or **Dark** control switches the native surfaces and the review viewer together. Use **⌘L** to focus the composer, **Enter** to send, and **Shift+Enter** for a new line.

## Run the fixture

Use an Apple Silicon Mac with the Xcode command-line tools, a recent stable Rust toolchain, and the repository's Bun dependencies installed. From the repository root:

```sh
bun run --cwd packages/protocol build
cargo +stable run --locked --manifest-path packages/desktop-gpui/Cargo.toml -- --fixture
```

Click **Start a session** and send a prompt to receive a scripted Markdown reply and two file edits over a real loopback WebSocket. Use **Open workspace** to select a folder with the macOS picker. Select **Changes** to switch files and see additions and deletions in split or unified layout. The fixture uses a temporary daemon home and workspace. For an automated check, replace `--fixture` with `--smoke`. The smoke creates two sessions, verifies each streamed reply, switches back to the first session and checks its draft and transcript, then selects another file in the tree and checks highlighted split and unified diffs.

## Connect to a local daemon

Start the daemon and supply a workspace path and an installed provider ID:

```sh
cargo +stable run --locked --manifest-path packages/desktop-gpui/Cargo.toml -- \
  /absolute/path/to/workspace opencode
```

Use `--endpoint ws://127.0.0.1:PORT` for a daemon on a different port. Set `SUPAPLANE_AUTH_TOKEN` when the daemon requires it. The provider argument is the default for **New session**. The daemon broadcasts newly started sessions without a request ID, so use one session starter per workspace and provider during this trial. Existing sessions are selectable, with the transcript populated from events received while this window is connected.

The review button appears when a tool result supplies `path`, `before`, and `after` strings. The separate review bundle and WebView start on first open. Each review URL serves the selected session’s reported edits and local renderer assets, and its payload is cleared on close. Reopen Changes to load edits reported after the panel opened.
