---
number: "0001"
date: 2026-12-11
raising_team: Supaplane
prepared_by: Codex
status: proposed
---

# 0001. Build the native desktop workbench with GPUI

## Context

Supaplane has an opt-in Apple Silicon macOS workbench built with Rust and GPUI Kit. It implements the Fold workspace navigation, streaming transcript, composer and inspector. The shared daemon owns workspaces, sessions and agent execution. The desktop app uses a Bun sidecar that connects through the existing Supaplane client and WebSocket protocol. [GPUI workbench](../../packages/desktop-native/README.md) · [Architecture](../architecture.md)

The local live-session check verified composer shortcuts, AppKit marked-text cancellation and Japanese commit, and highlighted split and unified diffs with file switching. A simulated Enter while text was marked caused an unintended submission, which the daemon recorded. A real macOS input method and a spoken VoiceOver pass still need verification. The local ACP test provider also needed a temporary stdin-pipe workaround to start. [ACP startup code](../../packages/server/src/server/agent/providers/acp/acp-provider.ts)

## Decision

Use GPUI Kit as the target for the native macOS desktop workbench. Render the Fold shell, transcript and composer in GPUI. Use WKWebView with Pierre Trees and Pierre Diffs for changed-file review. Keep the Supaplane client and WebSocket protocol as the connection to the shared daemon.

Make GPUI the default desktop app after the release gates pass.

## Release gates

- **Keyboard and IME.** Verify keyboard navigation between workspaces, sessions, the composer and review. With an active macOS input method, confirm that Enter during composition never submits a prompt. Test conversion, cancellation, committing text and a subsequent explicit send.
- **VoiceOver.** Verify control names and selection state, transcript announcements, composer editing, and access to additions and deletions. Check focus when entering and leaving the embedded diff viewer.
- **Session recovery.** Verify reconnect and app reopen against a live daemon. Restore the transcript and reviewable edits, retain drafts, and avoid duplicate messages when replaying events. The current sidecar disables reconnect. [GPUI bridge](../../packages/desktop-native/bridge.ts)
- **Packaged desktop.** Verify that an installed build starts, supervises, and shuts down the local daemon and sidecar, and serves the review bundle. Repeat the shared-session checks with an unmodified daemon, including ACP provider startup.

## Consequences

The native workbench can adopt GPUI’s rendering and input primitives while reusing Supaplane’s daemon and diff renderer. The release must carry and validate the sidecar and review bundle. The boundary between GPUI and WKWebView requires explicit keyboard and accessibility testing.

The browser and mobile clients continue to consume the shared daemon protocol independently of the desktop renderer.
