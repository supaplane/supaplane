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

The unsigned configuration deliberately sets `mac.identity: null`, disables hardened runtime and notarization, and passes `--publish never`. The packaging script also disables automatic identity discovery and removes signing and notarization credentials from its child environment. Supplying credentials to that command will not create a signed release.

The separate local signing preparation in `scripts/desktop/signing/` is **for review only**. Its command-runner tests use fixtures; no signed or notarized Supaplane build has been validated. It never publishes. A future signed execution requires separate authorization and all of these inputs:

- The confirmed Apple Developer Team ID and intended registered desktop bundle identifier. `dev.echohello.supaplane.desktop` is the proposed identifier, not proof of account registration.
- A non-placeholder numeric `major.minor.patch` version already present as both `CFBundleShortVersionString` and `CFBundleVersion` in the input app. The existing `0.0.0` unsigned candidate cannot be signed by this workflow.
- One accessible, valid **Developer ID Application** certificate and its private key on the signing Mac, and its 40-hex SHA-1 certificate fingerprint. The script requires the exact fingerprint and matching team; it does not select an identity automatically.
- A named, previously provisioned `notarytool` keychain profile, its explicit absolute keychain file path, and valid authorization for the intended Apple team. Apple supports an App Store Connect API key or an Apple ID with an app-specific password when provisioning a profile. The script tests the profile in that keychain with `notarytool history` before signing. The history response does not independently identify the team, so the operator must verify the profile's account and team out of band. Do not place passwords, keys or certificates in this repository, command arguments, output or logs.
- An independently verified vendor Team ID and reviewed vendor entitlement digest, plus a reviewed input inventory digest. The current packaged Claude SDK executable fails `codesign --verify --strict` on this machine, as does the byte-identical installed dependency. Signature metadata from a failing signature is not a trusted vendor identity or entitlement policy. Obtain and verify a valid upstream-signed replacement, or separately review an explicit re-signing and entitlement policy with clear ownership and provenance before a signed build can proceed. There is no default bypass or automatic vendor replacement, stripping or re-signing.
- A chosen final version, checksums, distribution destination and update policy. No auto-updater, update feed, release upload, Homebrew cask or release workflow is configured. Publication requires its own authorization.

Do not commit certificates, API keys, or generated installers. Unsigned builds may require a local macOS security override and are not suitable for public distribution.

### Non-mutating review

With an existing unpacked arm64 app, this command reads the bundle and prints its full inventory digest, code paths, executable resources and symlink targets. It does not run signing tools, query identities, access keychain credentials, make network requests or write into the app, even when credential environment variables are set:

```sh
bun run plan:desktop:signing --app /absolute/path/to/Supaplane.app
```

Review the listed paths and the `inventorySha256` for the exact intended input. The observed policy covers the arm64 candidate built with Electron 41.9.2, electron-builder 26.17.0 and Claude Agent SDK arm64 0.3.222. Its 16 Mach-O files, eight nested code bundles, 14 executable-bit resources and internal symlinks are explicitly inventoried. New, missing or unexpected Mach-O files, executable resources, nested code bundles, hard links, broken links, and links escaping the app fail review. Signed builds and future dependency updates can legitimately change the inventory and need a fresh, explicit policy review. The plan also hashes ordinary resources; it is not a substitute for reviewing source provenance. Intel macOS is outside this signing policy.

The Claude executable's valid vendor signature must be verified before trusting its team or entitlements. After obtaining a valid replacement, inspect its verified signer and all entitlements independently. The digest expected by the script is SHA-256 of the UTF-8 JSON object whose top-level entitlement keys are sorted lexicographically, without whitespace. This pins vendor entitlements separately from Supaplane's policy; it does not grant those entitlements to Supaplane. A vendor executable containing `get-task-allow`, `disable-library-validation` or `allow-unsigned-executable-memory` is rejected even if its digest matches. If a valid vendor build requires one of these, stop for a separate security and distribution-policy review rather than weakening the policy silently.

For a valid, independently reviewed vendor executable, the following read-only commands show the verified signature and entitlements and calculate the digest expected by this implementation. Run them from the repository root; stop immediately if signature verification fails:

```sh
codesign --verify --strict --verbose=2 "$VENDOR_EXECUTABLE"
codesign --display --verbose=4 "$VENDOR_EXECUTABLE"
codesign --display --entitlements :- "$VENDOR_EXECUTABLE" 2>/dev/null | plutil -convert json -o - -
codesign --display --entitlements :- "$VENDOR_EXECUTABLE" 2>/dev/null | plutil -convert json -o - - | node --input-type=module -e 'import { readFileSync } from "node:fs"; import { entitlementDigest } from "./scripts/desktop/signing/release.mjs"; console.log(entitlementDigest(JSON.parse(readFileSync(0, "utf8"))))'
```

### Future explicitly authorised execution

After the inputs and this implementation have been reviewed, the following shows the required form. All variables are non-secret identifiers or reviewed hashes; the private key and notarization credentials stay in the keychain. This command signs and submits to Apple, so do not run it merely to check the setup:

```sh
node scripts/desktop/sign-macos.mjs execute \
  --app "$REVIEWED_APP" --output "$NEW_OUTPUT_DMG" \
  --bundle-id "$BUNDLE_ID" --version "$RELEASE_VERSION" --team-id "$TEAM_ID" \
  --identity "$DEVELOPER_ID_CERTIFICATE_SHA1" --notary-profile "$NOTARY_PROFILE" --notary-keychain "$NOTARY_KEYCHAIN_PATH" \
  --vendor-team-id "$VERIFIED_VENDOR_TEAM_ID" --inventory-sha256 "$REVIEWED_INVENTORY_SHA256" \
  --vendor-entitlements-sha256 "$REVIEWED_VENDOR_ENTITLEMENTS_SHA256"
```

The path makes a private staging copy and checks the inventory again. It verifies the vendor's original Developer ID signature and preserves that executable byte-for-byte. It signs the remaining known Mach-O files and bundles from the inside out, without `codesign --deep` for signing. It checks each signature against its intended identifier, Apple Developer ID chain, team, secure timestamp, runtime and entitlements, and also requires the chosen certificate fingerprint for Supaplane-signed code; `--deep` is used only as an additional verification. It then submits the verified app archive, requires an `Accepted` result and a matching issue-free notarization log, staples and validates the app, and repeats the accepted-log and stapling checks for the signed DMG. Finally it mounts the DMG read-only, compares and re-verifies its app, checks Gatekeeper for both, and creates the output only after success. Existing output is never overwritten. A submission can continue at Apple if the local 30-minute wait times out; no output is produced and the operator must inspect the submission before retrying.

The app and Electron helpers use hardened runtime with only `com.apple.security.cs.allow-jit`; embedded libraries and tools receive no entitlements. This initial policy avoids `get-task-allow`, disabled library validation and unsigned executable memory. The vendor process retains its separately reviewed signed entitlements. Real hardened-runtime startup, subprocess behavior, Apple authentication, signing, both notarizations, stapling, and Gatekeeper are **not yet tested** and must be proved on a clean Mac before distribution. The script rejects inherited `APPLE_*`, `CSC_*` and `WIN_CSC_*` environment values in execute mode to avoid selecting a second credential source.

This flow is separate from electron-builder's notarization integration. In pinned electron-builder 26.17.0, `mac.notarize: true` alone can still warn and skip if credentials are missing. Here a missing profile, failed command, unaccepted or malformed response, warning in an Apple log, invalid staple, or failed Gatekeeper assessment aborts the operation rather than returning an unsigned or unnotarized installer.

Pidex's local reference also builds Windows NSIS/portable x64 and Linux AppImage/DEB x64 and generates Homebrew, Winget, and Scoop manifests. Supaplane does not yet claim those targets or channels: each needs its own dependency, executable-path, signing, packaging, and clean-machine validation. Intel macOS packaging is configured but remains unverified until exercised on that target.

References: [electron-builder v26 application contents](https://www.electron.build/v26/docs/contents/), [electron-builder v26 macOS options](https://www.electron.build/v26/docs/mac/), [Electron notarization and entitlements](https://packages.electronjs.org/notarize/v3.1.2/index.html), [Apple's inside-out signing guidance](https://developer.apple.com/documentation/xcode/creating-distribution-signed-code-for-the-mac), [Apple's notarization workflow](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow), and [Electron ESM preload requirements](https://www.electronjs.org/docs/latest/tutorial/esm).
