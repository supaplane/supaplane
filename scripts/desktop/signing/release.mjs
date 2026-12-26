import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, copyFile, link, mkdir, mkdtemp, realpath, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { bundles, executableResources, machos, vendorPath } from "./policy.mjs";
import { assertResourceIntegrity, inventoryBundle, SigningPreparationError } from "./inventory.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const codesign = "/usr/bin/codesign";
const xcrun = "/usr/bin/xcrun";
const plutil = "/usr/bin/plutil";
const jit = "com.apple.security.cs.allow-jit";
const forbiddenEntitlements = [
  "com.apple.security.get-task-allow",
  "com.apple.security.cs.disable-library-validation",
  "com.apple.security.cs.allow-unsigned-executable-memory",
];
const fail = (message) => {
  throw new SigningPreparationError(message);
};

export function validateReleaseConfig(config, env = {}) {
  if (config.mode !== "execute") fail("Explicit execute mode is required");
  if (!path.isAbsolute(config.app ?? "") || !config.app.endsWith(".app"))
    fail("An absolute app path is required");
  if (!path.isAbsolute(config.output ?? "") || !config.output.endsWith(".dmg"))
    fail("An absolute DMG output path is required");
  if (!/^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(config.bundleId ?? ""))
    fail("A valid intended bundle ID is required");
  if (
    !/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(config.version ?? "") ||
    config.version === "0.0.0"
  )
    fail("A non-placeholder numeric release version is required");
  if (
    !/^[A-Z0-9]{10}$/.test(config.teamId ?? "") ||
    !/^[A-Z0-9]{10}$/.test(config.vendorTeam ?? "") ||
    config.teamId === config.vendorTeam
  )
    fail("Distinct intended app and vendor team IDs are required");
  if (!/^[A-Fa-f0-9]{40}$/.test(config.identity ?? ""))
    fail("A Developer ID certificate fingerprint is required");
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(config.notaryProfile ?? ""))
    fail("One notarytool keychain profile is required");
  if (!path.isAbsolute(config.notaryKeychain ?? ""))
    fail("An absolute notarytool keychain path is required");
  if (
    !/^[a-f0-9]{64}$/.test(config.inventoryDigest ?? "") ||
    !/^[a-f0-9]{64}$/.test(config.vendorEntitlementsDigest ?? "")
  )
    fail("Reviewed inventory and vendor entitlement digests are required");
  if (Object.entries(env).some(([key, value]) => /^(APPLE_|CSC_|WIN_CSC_)/.test(key) && value))
    fail("Conflicting credential environment: use only the explicit keychain profile and identity");
  return config;
}

export function runCommand(command, args, { input } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const limit = 4 * 1024 * 1024;
    let overflow = false;
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      if (stdout.length > limit) {
        overflow = true;
        child.kill();
      }
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
      if (stderr.length > limit) {
        overflow = true;
        child.kill();
      }
    });
    child.once("error", () =>
      reject(new SigningPreparationError(`Could not run ${path.basename(command)}`)),
    );
    const streamError = () => {
      child.kill();
      reject(new SigningPreparationError(`${path.basename(command)} failed`));
    };
    child.stdin.once("error", streamError);
    child.stdout.once("error", streamError);
    child.stderr.once("error", streamError);
    child.once("close", (code) => {
      if (code !== 0 || overflow)
        reject(new SigningPreparationError(`${path.basename(command)} failed`));
      else resolve({ stdout, stderr });
    });
    child.stdin.end(input);
  });
}

function parseJson(value, label) {
  try {
    const result = JSON.parse(value);
    if (!result || typeof result !== "object" || Array.isArray(result)) fail(`Malformed ${label}`);
    return result;
  } catch {
    fail(`Malformed ${label}`);
  }
}

export function entitlementDigest(value) {
  return createHash("sha256")
    .update(
      JSON.stringify(
        Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
      ),
    )
    .digest("hex");
}

function requirement(team, codeId, fingerprint) {
  const id = codeId ? ` and identifier "${codeId}"` : "";
  const certificate = fingerprint ? ` and certificate leaf = H"${fingerprint}"` : "";
  return `=anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = "${team}"${certificate}${id}`;
}

function identifier(item, bundleId) {
  if (item.role === "app") return bundleId;
  if (item.role === "vendor") return "com.anthropic.claude-code";
  if (item.role === "helper") return `${bundleId}${item.suffix}`;
  if (item.id) return item.id;
  return `${bundleId}.nested.${item.suffix}`;
}

async function readEntitlements(target, run) {
  const result = await run(codesign, ["-d", "--entitlements", ":-", target]);
  if (!result.stdout.trim()) return {};
  const converted = await run(plutil, ["-convert", "json", "-o", "-", "-"], {
    input: result.stdout,
  });
  return parseJson(converted.stdout, "entitlements");
}

async function verifySignature(target, item, config, run) {
  const team = item.role === "vendor" ? config.vendorTeam : config.teamId;
  const id = identifier(item, config.bundleId);
  await run(codesign, [
    "--verify",
    "--strict",
    "--verbose=2",
    "-R",
    requirement(team, id, item.role === "vendor" ? undefined : config.identity),
    target,
  ]);
  const details = await run(codesign, ["-dv", "--verbose=4", target]);
  const text = `${details.stdout}\n${details.stderr}`;
  const lines = text.split(/\r?\n/);
  const timestamp = lines
    .find((line) => line.startsWith("Timestamp="))
    ?.slice("Timestamp=".length)
    .trim();
  if (
    !lines.includes(`TeamIdentifier=${team}`) ||
    !lines.includes(`Identifier=${id}`) ||
    !/^Authority=Developer ID Application:/m.test(text) ||
    !timestamp ||
    /^(none|not set|invalid)$/i.test(timestamp) ||
    /Signature=adhoc/i.test(text)
  )
    fail(`Unexpected signature identity or timestamp: ${item.path}`);
  if (
    ["app", "helper", "tool", "vendor"].includes(item.role) &&
    !/flags=0x[0-9a-f]+\([^)]*\bruntime\b/i.test(text)
  )
    fail(`Hardened runtime missing: ${item.path}`);
  if (item.role === "disk-image") return;
  const entitlements = await readEntitlements(target, run);
  if (forbiddenEntitlements.some((key) => Object.hasOwn(entitlements, key)))
    fail(`Unapproved broad entitlement present: ${item.path}`);
  if (item.role === "vendor") {
    if (entitlementDigest(entitlements) !== config.vendorEntitlementsDigest)
      fail("Vendor entitlements differ from the reviewed digest");
  } else {
    const expected = ["app", "helper"].includes(item.role) ? { [jit]: true } : {};
    if (JSON.stringify(entitlements) !== JSON.stringify(expected))
      fail(`Unexpected entitlements: ${item.path}`);
  }
}

async function verifyBundle(app, config, run) {
  for (const item of [...machos, ...bundles, { path: ".", role: "app" }]) {
    await verifySignature(path.join(app, item.path), item, config, run);
  }
  await run(codesign, ["--verify", "--deep", "--strict", "--verbose=2", app]);
}

async function readPlistValue(file, key, run) {
  const result = await run(plutil, ["-extract", key, "raw", "-o", "-", file]);
  return result.stdout.trim();
}

async function checkAppInfo(app, config, run) {
  const info = path.join(app, "Contents/Info.plist");
  if (
    (await readPlistValue(info, "CFBundleIdentifier", run)) !== config.bundleId ||
    (await readPlistValue(info, "CFBundleShortVersionString", run)) !== config.version ||
    (await readPlistValue(info, "CFBundleVersion", run)) !== config.version ||
    (await readPlistValue(info, "CFBundleExecutable", run)) !== "Supaplane"
  )
    fail("Bundle identity or version does not match the intended release");
}

async function checkIdentity(config, run) {
  const result = await run("/usr/bin/security", ["find-identity", "-v", "-p", "codesigning"]);
  const matches = result.stdout
    .split("\n")
    .filter((line) => line.toUpperCase().includes(config.identity.toUpperCase()));
  if (
    matches.length !== 1 ||
    !matches[0].includes("Developer ID Application:") ||
    !matches[0].includes(`(${config.teamId})`)
  )
    fail("Signing identity is missing, ambiguous, or belongs to the wrong team");
}

async function checkEntitlementFiles(run) {
  for (const name of ["entitlements-app.plist", "entitlements-helper.plist"]) {
    const result = await run(plutil, ["-convert", "json", "-o", "-", path.join(here, name)]);
    if (
      JSON.stringify(parseJson(result.stdout, "entitlements file")) !==
      JSON.stringify({ [jit]: true })
    )
      fail("Signing entitlements are not the reviewed minimal policy");
  }
}

function signArguments(item, target, config) {
  const args = ["--force", "--timestamp", "--sign", config.identity];
  if (!item.bundle) args.push("--identifier", identifier(item, config.bundleId));
  if (["app", "helper", "tool"].includes(item.role)) args.push("--options", "runtime");
  if (["app", "helper"].includes(item.role))
    args.push("--entitlements", path.join(here, `entitlements-${item.role}.plist`));
  args.push(target);
  return args;
}

async function submit(file, profile, keychain, run) {
  const result = await run(xcrun, [
    "notarytool",
    "submit",
    file,
    "--keychain-profile",
    profile,
    "--keychain",
    keychain,
    "--wait",
    "--timeout",
    "30m",
    "--output-format",
    "json",
  ]);
  const response = parseJson(result.stdout, "notary response");
  if (
    response.status !== "Accepted" ||
    typeof response.id !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(response.id)
  )
    fail("Notarisation did not return an accepted submission");
  const rawLog = await run(xcrun, [
    "notarytool",
    "log",
    response.id,
    "--keychain-profile",
    profile,
    "--keychain",
    keychain,
  ]);
  const log = parseJson(rawLog.stdout, "notary log");
  if (
    typeof log.jobId !== "string" ||
    log.jobId.toLowerCase() !== response.id.toLowerCase() ||
    log.status !== "Accepted" ||
    !(log.issues === null || (Array.isArray(log.issues) && log.issues.length === 0))
  )
    fail("Notarisation log is malformed or requires review");
}

async function checkNotaryProfile(profile, keychain, run) {
  const result = await run(xcrun, [
    "notarytool",
    "history",
    "--keychain-profile",
    profile,
    "--keychain",
    keychain,
    "--output-format",
    "json",
  ]);
  if (!Array.isArray(parseJson(result.stdout, "notary history").history))
    fail("Notary credentials did not return a valid history");
}

async function assess(target, kind, run) {
  const args =
    kind === "dmg"
      ? [
          "--assess",
          "--type",
          "open",
          "--context",
          "context:primary-signature",
          "--verbose=4",
          target,
        ]
      : ["--assess", "--type", "execute", "--verbose=4", target];
  const result = await run("/usr/sbin/spctl", args);
  const output = `${result.stdout}\n${result.stderr}`;
  if (
    !/^.+:\s*accepted(?:\s|$)/im.test(output) ||
    !/^source=Notarized Developer ID\s*$/im.test(output) ||
    /\b(?:rejected|denied|not accepted)\b/i.test(output)
  )
    fail("Gatekeeper did not accept the notarised product");
}

export async function executeRelease(
  input,
  { run = runCommand, inventory = inventoryBundle, env = process.env } = {},
) {
  const config = validateReleaseConfig(input, env);
  const source = await realpath(config.app);
  const outputParent = await realpath(path.dirname(config.output));
  if (outputParent === source || outputParent.startsWith(`${source}${path.sep}`))
    fail("Output cannot be inside the input bundle");
  const output = path.join(outputParent, path.basename(config.output));
  try {
    await access(output);
    fail("Output already exists");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const initial = await inventory(source);
  if (initial.digest !== config.inventoryDigest)
    fail("Input inventory differs from the reviewed digest");
  const temp = await mkdtemp(path.join(os.tmpdir(), "supaplane-signing-"));
  let mounted = false;
  const app = path.join(temp, "Supaplane.app");
  const payload = path.join(temp, "payload");
  const dmg = path.join(temp, "Supaplane.dmg");
  const mount = path.join(temp, "mount");
  try {
    await run("/usr/bin/ditto", [source, app]);
    const copied = await inventory(app);
    if (copied.digest !== initial.digest) fail("Staging copy differs from reviewed input");
    try {
      await verifySignature(
        path.join(app, vendorPath),
        machos.find((item) => item.role === "vendor"),
        config,
        run,
      );
    } catch {
      fail(
        "Could not verify the Claude SDK executable's vendor signature and policy; obtain a verified vendor build or review a new distribution policy",
      );
    }
    await checkAppInfo(app, config, run);
    await checkEntitlementFiles(run);
    const notaryKeychain = await realpath(config.notaryKeychain);
    if (!(await stat(notaryKeychain)).isFile()) fail("Notary keychain is not a file");
    await checkIdentity(config, run);
    await checkNotaryProfile(config.notaryProfile, notaryKeychain, run);
    const targets = [
      ...machos
        .filter((item) => item.role !== "vendor")
        .map((item) => ({ ...item, bundle: false })),
      ...bundles.map((item) => ({ ...item, bundle: true })),
      { path: ".", role: "app", bundle: true },
    ].sort((a, b) => b.path.split("/").length - a.path.split("/").length);
    for (const item of targets)
      await run(codesign, signArguments(item, path.join(app, item.path), config));
    const signed = await inventory(app);
    assertResourceIntegrity(initial, signed);
    await verifyBundle(app, config, run);
    const zip = path.join(temp, "Supaplane.zip");
    await run("/usr/bin/ditto", ["-c", "-k", "--sequesterRsrc", "--keepParent", app, zip]);
    await submit(zip, config.notaryProfile, notaryKeychain, run);
    await run(xcrun, ["stapler", "staple", app]);
    await run(xcrun, ["stapler", "validate", app]);
    const stapled = await inventory(app);
    assertResourceIntegrity(initial, stapled, { stapled: true });
    await verifyBundle(app, config, run);
    await mkdir(payload);
    await run("/usr/bin/ditto", [app, path.join(payload, "Supaplane.app")]);
    if ((await inventory(path.join(payload, "Supaplane.app"))).digest !== stapled.digest)
      fail("DMG payload differs from stapled app");
    await run("/usr/bin/hdiutil", [
      "create",
      "-fs",
      "HFS+",
      "-format",
      "UDZO",
      "-volname",
      "Supaplane",
      "-srcfolder",
      payload,
      dmg,
    ]);
    await run(codesign, [
      "--force",
      "--timestamp",
      "--sign",
      config.identity,
      "--identifier",
      `${config.bundleId}.dmg`,
      dmg,
    ]);
    const dmgItem = { path: "DMG", role: "disk-image", id: `${config.bundleId}.dmg` };
    await verifySignature(dmg, dmgItem, config, run);
    await submit(dmg, config.notaryProfile, notaryKeychain, run);
    await run(xcrun, ["stapler", "staple", dmg]);
    await run(xcrun, ["stapler", "validate", dmg]);
    await verifySignature(dmg, dmgItem, config, run);
    await assess(dmg, "dmg", run);
    await mkdir(mount);
    mounted = true;
    await run("/usr/bin/hdiutil", ["attach", "-readonly", "-nobrowse", "-mountpoint", mount, dmg]);
    const installed = path.join(mount, "Supaplane.app");
    if ((await inventory(installed)).digest !== stapled.digest)
      fail("Mounted installer differs from stapled app");
    await run(xcrun, ["stapler", "validate", installed]);
    await verifyBundle(installed, config, run);
    await assess(installed, "app", run);
    await run("/usr/bin/hdiutil", ["detach", mount]);
    mounted = false;
    const outputStage = await mkdtemp(path.join(outputParent, ".supaplane-signing-output-"));
    try {
      const complete = path.join(outputStage, "Supaplane.dmg");
      await copyFile(dmg, complete, constants.COPYFILE_EXCL);
      await link(complete, output);
    } finally {
      await rm(outputStage, { recursive: true, force: true });
    }
    return { output };
  } finally {
    if (mounted) {
      try {
        await run("/usr/bin/hdiutil", ["detach", mount]);
        mounted = false;
      } catch {
        // Retain the mount directory rather than recursively removing a mounted volume.
      }
    }
    if (!mounted) await rm(temp, { recursive: true, force: true });
  }
}

export async function planRelease(app) {
  const result = await inventoryBundle(app);
  return {
    inventorySha256: result.digest,
    files: result.entries.filter((entry) => entry.type !== "directory").length,
    machos: machos.map((item) => item.path),
    bundles: bundles.map((item) => item.path),
    executableResources,
    symlinks: result.entries.filter((entry) => entry.type === "link"),
  };
}
