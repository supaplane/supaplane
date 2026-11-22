# Electron desktop packaging

Supaplane's local desktop package uses Electron and electron-builder 26.17.0. The current configuration produces **unsigned, unnotarized local macOS builds only**. It never publishes, signs, notarizes, creates a tag, or uploads an installer. The manual `desktop package check` workflow builds and verifies an unpacked app without uploading it.

## Build and verify locally

Install the tool versions in `mise.toml` and run `bun install --frozen-lockfile`. On macOS, build an unpacked app and exercise its packaged Claude executable, daemon, preload bridge, renderer, native 200% zoom, and clean shutdown without external HTTP access. The verifier also injects synthetic events into its isolated renderer to check that opening a structured diff loads its packaged chunk from the embedded daemon over loopback:

```sh
bun run package:desktop:mac --dir --out /tmp/supaplane-desktop
bun run verify:desktop:mac /tmp/supaplane-desktop/mac-arm64/Supaplane.app
```

On Intel macOS, the output directory is `mac-x64`. Omit `--dir` to build a DMG and ZIP, or pass `--target dmg` or `--target zip` for one format. Use `--arch arm64` or `--arch x64` to select the architecture. The default architecture is the build host's architecture, and the default output is `dist/desktop`. The smoke rejects resource links outside the bundle and launches from an empty temporary directory with a fresh home and a system-only executable path. The install step needs registry access unless the Bun cache already contains the locked packages; electron-builder also needs its matching Electron and packaging-tool downloads cached or reachable.

The packager builds in a temporary workspace, installs a filtered production dependency graph for the target architecture, and copies the compiled desktop, web, server, client, and protocol packages into the app. The desktop entry and renderer keep their workspace-relative layout under `Contents/Resources/app`. ASAR is disabled for this first packaging path so the Claude SDK's platform executable and Node worker files have ordinary filesystem paths. This makes the app larger and leaves JavaScript files directly inspectable; ASAR can be reconsidered after testing every executable and worker path. The app icon uses the shared 1024-pixel Figma charcoal tile in `brand/tiles/supaplane-charcoal-1024.png`; the verification script checks the packaged icon against it.

## Release prerequisites

The local configuration deliberately sets `mac.identity: null`, disables hardened runtime and notarization, and passes `--publish never`. The packaging script also disables automatic identity discovery and removes signing and notarization credentials from its child environment. Supplying credentials to this command will not create a signed release. An actual release needs a separately authorized build path and a reviewed signed configuration. For macOS direct distribution that includes:

- A confirmed Apple Developer Team ID (`APPLE_TEAM_ID` where required) and registered desktop bundle identifier (`dev.echohello.supaplane.desktop` is the proposed identifier).
- A Developer ID Application certificate and private key, supplied to CI as `CSC_LINK` and `CSC_KEY_PASSWORD` or through an approved keychain.
- Notarization credentials: an App Store Connect API key file path (`APPLE_API_KEY`), key ID (`APPLE_API_KEY_ID`), and issuer ID (`APPLE_API_ISSUER`); alternatively Apple's supported Apple ID or keychain-profile credentials. For the pinned electron-builder 26.17.0, provide a path to the `.p8` file. Hardened runtime and appropriate Electron entitlements must be configured and tested before signing.
- A chosen release version/tag, checksums, a destination for the DMG/ZIP, and an explicit update policy. If GitHub Releases is selected, the release workflow needs a repository and a token with `contents: write`; a separate tap repository would need its own appropriately scoped token. No auto-updater, update feed, Homebrew cask or release upload is currently configured.

Do not commit certificates, API keys, or generated installers. Unsigned builds may require a local macOS security override and are not suitable for public distribution.

The signed path must verify all nested executables, including the packaged Claude SDK binary, and fail if signing or notarization is skipped. In electron-builder 26.17.0, `mac.notarize: true` alone does not fail when no notarization credentials are available. Verify Apple's accepted result and the stapled ticket, then test the downloaded installer with Gatekeeper on a clean Mac before publication.

Pidex's local reference also builds Windows NSIS/portable x64 and Linux AppImage/DEB x64 and generates Homebrew, Winget, and Scoop manifests. Supaplane does not yet claim those targets or channels: each needs its own dependency, executable-path, signing, packaging, and clean-machine validation. Intel macOS packaging is configured but remains unverified until exercised on that target.

References: [electron-builder application contents](https://www.electron.build/v26/docs/contents/), [macOS signing and notarization](https://www.electron.build/v26/docs/mac/), and [Electron ESM preload requirements](https://www.electronjs.org/docs/latest/tutorial/esm).
