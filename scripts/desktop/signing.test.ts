import { execFile } from "node:child_process";
import {
  access,
  chmod,
  cp,
  link,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runCli } from "./sign-macos.mjs";
import { inventoryBundle } from "./signing/inventory.mjs";
import { bundles, executableResources, machos, vendorPath } from "./signing/policy.mjs";
import { entitlementDigest, executeRelease, planRelease, runCommand } from "./signing/release.mjs";

const team = "TEAM123456";
const vendorTeam = "VENDOR1234";
const identity = "A".repeat(40);
const bundleId = "dev.echohello.supaplane.desktop";
const jit = { "com.apple.security.cs.allow-jit": true };
const vendorEntitlements = { "com.example.vendor": true };
const temporary: string[] = [];
const execFileAsync = promisify(execFile);

afterEach(async () => {
  for (const directory of temporary.splice(0))
    await rm(directory, { recursive: true, force: true });
});

async function fixture() {
  const directory = await mkdtemp(path.join(os.tmpdir(), "supaplane-signing-test-"));
  temporary.push(directory);
  const app = path.join(directory, "Supaplane.app");
  for (const item of machos) {
    const file = path.join(app, item.path);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, Buffer.from("cffaedfe0c000001", "hex"));
    await chmod(file, 0o755);
  }
  for (const item of executableResources) {
    const file = path.join(app, item);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, "fixture executable resource\n");
    await chmod(file, 0o755);
  }
  await writeFile(path.join(app, "Contents", "Info.plist"), "fixture metadata");
  await writeFile(path.join(app, "Contents", "resource.txt"), "reviewed resource");
  const notaryKeychain = path.join(directory, "fixture.keychain-db");
  await writeFile(notaryKeychain, "synthetic keychain placeholder");
  const inventory = await inventoryBundle(app);
  const config = {
    mode: "execute",
    app,
    output: path.join(directory, "review.dmg"),
    bundleId,
    version: "1.2.3",
    teamId: team,
    vendorTeam,
    identity,
    notaryProfile: "review-profile",
    notaryKeychain,
    inventoryDigest: inventory.digest,
    vendorEntitlementsDigest: entitlementDigest(vendorEntitlements),
  };
  return { app, config, directory, inventory };
}

type Failure = {
  identity?: "missing" | "wrong-team" | "ambiguous";
  vendor?: "invalid" | "wrong-team" | "changed-entitlements" | "debug" | "unsigned-memory";
  info?: "version";
  credential?: "missing" | "malformed";
  runtime?: boolean;
  appEntitlements?: boolean;
  tamper?: "resource" | "vendor";
  notary?: string;
  notaryNumber?: number;
  notaryLog?: "warning" | "malformed";
  stapler?: "staple" | "validate";
  gatekeeper?: boolean;
  command?: string;
};

function commandFixture(failure: Failure = {}) {
  const calls: Array<{ command: string; args: string[] }> = [];
  let submissions = 0;
  let payload = "";
  const getItem = (target: string) => {
    if (target.endsWith(".dmg")) return { path: "DMG", role: "disk-image", id: `${bundleId}.dmg` };
    const item = [...machos, ...bundles]
      .sort((a, b) => b.path.length - a.path.length)
      .find((candidate) => target.endsWith(`/${candidate.path}`));
    return item ?? { path: ".", role: "app" };
  };
  const itemIdentifier = (item: ReturnType<typeof getItem>) => {
    if (item.role === "app") return bundleId;
    if (item.role === "vendor") return "com.anthropic.claude-code";
    if (item.role === "helper") return `${bundleId}${item.suffix}`;
    return item.id ?? `${bundleId}.nested.${item.suffix}`;
  };
  const run = vi.fn<
    (
      command: string,
      args: string[],
      options?: { input?: string },
    ) => Promise<{ stdout: string; stderr: string }>
  >(async (command, args, options = {}) => {
    calls.push({ command, args: [...args] });
    if (path.basename(command) === failure.command) throw new Error("synthetic command failure");
    const target = args.at(-1) ?? "";
    const item = getItem(target);
    if (command.endsWith("/security")) {
      const line = `  1) ${identity} "Developer ID Application: Example (${failure.identity === "wrong-team" ? vendorTeam : team})"\n`;
      return {
        stdout:
          failure.identity === "missing"
            ? ""
            : failure.identity === "ambiguous"
              ? line + line
              : line,
        stderr: "",
      };
    }
    if (command.endsWith("/plutil")) {
      if (args.includes("-extract")) {
        const values: Record<string, string> = {
          CFBundleIdentifier: bundleId,
          CFBundleShortVersionString: failure.info ? "9.9.9" : "1.2.3",
          CFBundleVersion: "1.2.3",
          CFBundleExecutable: "Supaplane",
        };
        return { stdout: values[args[1]] ?? "", stderr: "" };
      }
      const data =
        options.input === "VENDOR"
          ? failure.vendor === "debug" || failure.vendor === "unsigned-memory"
            ? {
                [failure.vendor === "debug"
                  ? "com.apple.security.get-task-allow"
                  : "com.apple.security.cs.allow-unsigned-executable-memory"]: true,
              }
            : failure.vendor === "changed-entitlements"
              ? { changed: true }
              : vendorEntitlements
          : jit;
      return { stdout: JSON.stringify(data), stderr: "" };
    }
    if (command.endsWith("/codesign")) {
      if (args.includes("--verify")) {
        if (item.role === "vendor" && failure.vendor === "invalid")
          throw new Error("mock vendor signature rejected");
        return { stdout: "", stderr: "" };
      }
      if (args.includes("-dv")) {
        const actualTeam =
          item.role === "vendor" ? (failure.vendor === "wrong-team" ? team : vendorTeam) : team;
        const flags =
          failure.runtime && item.role === "helper" ? "flags=0x0(none)" : "flags=0x10000(runtime)";
        return {
          stdout: "",
          stderr: `Identifier=${itemIdentifier(item)}\nTeamIdentifier=${actualTeam}\nAuthority=Developer ID Application: Example\nTimestamp=Jan 1, 2026\n${flags}\n`,
        };
      }
      if (args[0] === "-d" && args.includes("--entitlements")) {
        if (item.role === "vendor") return { stdout: "VENDOR", stderr: "" };
        if (["app", "helper"].includes(item.role))
          return { stdout: failure.appEntitlements ? "" : "JIT", stderr: "" };
        return { stdout: "", stderr: "" };
      }
      if (args.includes("--force") && target.endsWith("/Supaplane.app") && failure.tamper) {
        const file = failure.tamper === "vendor" ? vendorPath : "Contents/resource.txt";
        await writeFile(path.join(target, file), "tampered");
      }
      return { stdout: "", stderr: "" };
    }
    if (command.endsWith("/ditto")) {
      if (args[0] === "-c") await writeFile(target, "fixture archive");
      else await cp(args[0], args[1], { recursive: true });
      return { stdout: "", stderr: "" };
    }
    if (command.endsWith("/xcrun")) {
      if (args[0] === "notarytool" && args[1] === "history") {
        if (failure.credential === "missing") throw new Error("mock missing notary credentials");
        return { stdout: failure.credential === "malformed" ? "{}" : '{"history":[]}', stderr: "" };
      }
      if (args[0] === "notarytool" && args[1] === "submit") {
        submissions++;
        const status =
          submissions === (failure.notaryNumber ?? 1) ? (failure.notary ?? "Accepted") : "Accepted";
        return {
          stdout:
            status === "malformed"
              ? "not json"
              : JSON.stringify({
                  ...(status === "missing-status"
                    ? {}
                    : { status: status === "missing-id" ? "Accepted" : status }),
                  ...(status === "missing-id"
                    ? {}
                    : { id: "01234567-89ab-cdef-0123-456789abcdef" }),
                }),
          stderr: "",
        };
      }
      if (args[0] === "notarytool" && args[1] === "log") {
        return {
          stdout:
            failure.notaryLog === "malformed"
              ? "{}"
              : JSON.stringify({
                  jobId: args[2],
                  status: "Accepted",
                  issues: failure.notaryLog === "warning" ? [{ severity: "warning" }] : null,
                }),
          stderr: "",
        };
      }
      if (failure.stapler && args[1] === failure.stapler) throw new Error("mock stapler failure");
      return { stdout: "", stderr: "" };
    }
    if (command.endsWith("/hdiutil")) {
      if (args[0] === "create") {
        payload = args[args.indexOf("-srcfolder") + 1];
        await writeFile(target, "fixture dmg");
      }
      if (args[0] === "attach")
        await cp(
          path.join(payload, "Supaplane.app"),
          path.join(args[args.indexOf("-mountpoint") + 1], "Supaplane.app"),
          { recursive: true },
        );
      return { stdout: "", stderr: "" };
    }
    if (command.endsWith("/spctl"))
      return {
        stdout: "",
        stderr: failure.gatekeeper
          ? `${target}: rejected\n`
          : `${target}: accepted\nsource=Notarized Developer ID\n`,
      };
    throw new Error(`Unexpected fixture command ${command}`);
  });
  return { run, calls };
}

describe("macOS signing preparation", () => {
  it("plans without mutating input or running credential or signing commands, even with credentials in the environment", async () => {
    const { app, inventory } = await fixture();
    const execute = vi.fn<() => never>(() => {
      throw new Error("must not execute");
    });
    const result = await runCli(
      ["plan", "--app", app],
      { APPLE_API_KEY: "nonempty", CSC_LINK: "nonempty" },
      { execute },
    );
    expect(result.inventorySha256).toBe(inventory.digest);
    expect((await inventoryBundle(app)).digest).toBe(inventory.digest);
    expect(execute).not.toHaveBeenCalled();
    await expect(
      runCli(["plan", "--app", app, "--output", "/tmp/never.dmg"], {}, { execute }),
    ).rejects.toThrow();
    await expect(runCli(["plan", "--app", app, "--app", app], {}, { execute })).rejects.toThrow();
    await expect(
      runCli(["plan", "--app", app, "--unknown", "value"], {}, { execute }),
    ).rejects.toThrow();
    await expect(runCli(["--app", app], {}, { execute })).rejects.toThrow();
    expect(execute).not.toHaveBeenCalled();
  });

  it("runs the real plan CLI without child commands or credential leakage under a complete fake credential environment", async () => {
    const { app, directory, inventory } = await fixture();
    const guard = path.join(directory, "guard.cjs");
    const marker = path.join(directory, "unexpected-child-command");
    await writeFile(
      guard,
      `
      const child = require('node:child_process');
      const fs = require('node:fs');
      for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) {
        child[name] = () => { fs.writeFileSync(process.env.SUPAPLANE_TEST_MARKER, name); throw Error('child command forbidden'); };
      }
      require('node:module').syncBuiltinESMExports();
    `,
    );
    const secret = "synthetic-test-credential";
    const result = await execFileAsync(
      process.execPath,
      ["--require", guard, path.resolve("scripts/desktop/sign-macos.mjs"), "plan", "--app", app],
      {
        env: {
          PATH: process.env.PATH ?? "",
          SUPAPLANE_TEST_MARKER: marker,
          APPLE_ID: secret,
          APPLE_APP_SPECIFIC_PASSWORD: secret,
          APPLE_TEAM_ID: team,
          APPLE_API_KEY: secret,
          APPLE_API_KEY_ID: secret,
          APPLE_API_ISSUER: secret,
          APPLE_KEYCHAIN: secret,
          APPLE_KEYCHAIN_PROFILE: secret,
          CSC_LINK: secret,
          CSC_KEY_PASSWORD: secret,
        },
      },
    );
    expect(JSON.parse(result.stdout).inventorySha256).toBe(inventory.digest);
    expect(result.stdout).not.toContain(secret);
    expect(result.stderr).not.toContain(secret);
    await expect(access(marker)).rejects.toMatchObject({ code: "ENOENT" });
    expect((await inventoryBundle(app)).digest).toBe(inventory.digest);
  });

  it("propagates child failures without exposing their output", async () => {
    const { directory } = await fixture();
    const secret = "synthetic-child-secret";
    let failure: unknown;
    try {
      await runCommand(process.execPath, [
        "-e",
        `process.stdout.write('${secret}'); process.stderr.write('${secret}'); process.exit(7)`,
      ]);
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(Error);
    expect(String(failure)).toContain("failed");
    expect(String(failure)).not.toContain(secret);
    await expect(runCommand(path.join(directory, "missing-executable"), [])).rejects.toThrow();
  });

  it("requires the complete explicit release identity and rejects conflicting credentials before any command", async () => {
    const { config } = await fixture();
    const { run } = commandFixture();
    for (const invalid of [
      { ...config, mode: "plan" },
      { ...config, version: "0.0.0" },
      { ...config, teamId: "WRONG" },
      { ...config, identity: "" },
      { ...config, notaryProfile: "" },
      { ...config, notaryKeychain: "relative.keychain-db" },
      { ...config, vendorTeam: team },
      { ...config, inventoryDigest: "" },
      { ...config, vendorEntitlementsDigest: "" },
    ])
      await expect(executeRelease(invalid, { run, env: {} })).rejects.toThrow();
    await expect(
      executeRelease(config, { run, env: { APPLE_API_KEY: "nonempty" } }),
    ).rejects.toThrow(/Conflicting/);
    expect(run).not.toHaveBeenCalled();
  });

  it("rejects changed input, unknown code, executable scripts and escaping links", async () => {
    const { app, config } = await fixture();
    const { run } = commandFixture();
    await writeFile(path.join(app, "Contents/resource.txt"), "changed");
    await expect(executeRelease(config, { run, env: {} })).rejects.toThrow(/inventory differs/);
    await writeFile(path.join(app, "Contents/resource.txt"), "reviewed resource");
    const binary = path.join(app, machos[0].path);
    await writeFile(binary, Buffer.from("cffaedfe0c000001ff", "hex"));
    await expect(executeRelease(config, { run, env: {} })).rejects.toThrow(/inventory differs/);
    await writeFile(binary, Buffer.from("cffaedfe0c000001", "hex"));
    const executable = path.join(app, executableResources[0]);
    await writeFile(executable, "changed executable resource\n");
    await expect(executeRelease(config, { run, env: {} })).rejects.toThrow(/inventory differs/);
    await writeFile(executable, "fixture executable resource\n");
    const extra = path.join(app, "Contents", "unknown");
    await writeFile(extra, Buffer.from("cffaedfe0c000001", "hex"));
    await expect(planRelease(app)).rejects.toThrow(/Unaccounted Mach-O/);
    await writeFile(extra, "script");
    await chmod(extra, 0o755);
    await expect(planRelease(app)).rejects.toThrow(/Unaccounted executable/);
    await rm(extra);
    await symlink("/tmp", extra);
    await expect(planRelease(app)).rejects.toThrow(/Absolute symlink/);
    await rm(extra);
    await symlink("../..", extra);
    await expect(planRelease(app)).rejects.toThrow(/Symlink escapes bundle/);
    await rm(extra);
    await link(executable, extra);
    await expect(planRelease(app)).rejects.toThrow(/Hard-linked file/);
    expect(run).not.toHaveBeenCalled();
  });

  it("blocks an invalid Claude signature before identity, keychain or notarisation access", async () => {
    const { config, directory } = await fixture();
    config.notaryKeychain = path.join(directory, "nonexistent-keychain");
    const { run, calls } = commandFixture({ vendor: "invalid" });
    await expect(executeRelease(config, { run, env: {} })).rejects.toThrow(/Claude SDK executable/);
    expect(
      calls.some(({ command }) => command.endsWith("/security") || command.endsWith("/xcrun")),
    ).toBe(false);
    expect(calls.some(({ args }) => args.includes("--force"))).toBe(false);
    await expect(readFile(config.output)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("never replaces an existing installer", async () => {
    const { config } = await fixture();
    const { run } = commandFixture();
    await writeFile(config.output, "existing installer");
    await expect(executeRelease(config, { run, env: {} })).rejects.toThrow(/already exists/);
    expect(await readFile(config.output, "utf8")).toBe("existing installer");
    expect(run).not.toHaveBeenCalled();
  });

  it("verifies inside-out signatures and both accepted tickets before copying the final installer", async () => {
    const { config } = await fixture();
    const { run, calls } = commandFixture();
    await expect(executeRelease(config, { run, env: {} })).resolves.toEqual({
      output: path.join(await realpath(path.dirname(config.output)), path.basename(config.output)),
    });
    expect(await readFile(config.output, "utf8")).toBe("fixture dmg");
    const signing = calls.filter(
      ({ command, args }) => command.endsWith("/codesign") && args.includes("--force"),
    );
    expect(signing).toHaveLength(25);
    expect(signing.every(({ args }) => !args.includes("--deep"))).toBe(true);
    expect(signing.some(({ args }) => args.at(-1)?.endsWith(vendorPath))).toBe(false);
    const ownRequirements = calls.filter(
      ({ args }) => args.includes("-R") && !args.at(-1)?.endsWith(vendorPath),
    );
    expect(ownRequirements.length).toBeGreaterThan(0);
    expect(
      ownRequirements.every(({ args }) => args[args.indexOf("-R") + 1].includes(identity)),
    ).toBe(true);
    const firstHelperFile = signing.findIndex(({ args }) =>
      args.at(-1)?.endsWith("Supaplane Helper.app/Contents/MacOS/Supaplane Helper"),
    );
    const firstHelperBundle = signing.findIndex(({ args }) =>
      args.at(-1)?.endsWith("Supaplane Helper.app"),
    );
    const outerApp = signing.findIndex(({ args }) => args.at(-1)?.endsWith("/Supaplane.app"));
    expect(firstHelperFile).toBeGreaterThanOrEqual(0);
    expect(firstHelperBundle).toBeGreaterThan(firstHelperFile);
    expect(outerApp).toBeGreaterThan(firstHelperBundle);
    const vendorVerify = calls.findIndex(
      ({ args }) => args.includes("--verify") && args.at(-1)?.endsWith(vendorPath),
    );
    expect(vendorVerify).toBeGreaterThan(-1);
    expect(vendorVerify).toBeLessThan(calls.indexOf(signing[0]));
    const submissions = calls.filter(
      ({ args }) => args[0] === "notarytool" && args[1] === "submit",
    );
    expect(submissions).toHaveLength(2);
    expect(submissions.every(({ args }) => args.includes("--keychain"))).toBe(true);
    expect(calls.filter(({ args }) => args[0] === "notarytool" && args[1] === "log")).toHaveLength(
      2,
    );
    expect(
      calls.filter(({ args }) => args[0] === "stapler" && args[1] === "validate"),
    ).toHaveLength(3);
    expect(calls.filter(({ command }) => command.endsWith("/spctl"))).toHaveLength(2);
    expect(
      calls.findIndex(({ args }) => args[0] === "notarytool" && args[1] === "submit"),
    ).toBeGreaterThan(calls.findIndex(({ args }) => args.includes("--deep")));
    expect(
      calls.findIndex(({ args }) => args[0] === "notarytool" && args[1] === "history"),
    ).toBeLessThan(calls.indexOf(signing[0]));
  });

  it.each([
    ["missing identity", { identity: "missing" }],
    ["wrong identity team", { identity: "wrong-team" }],
    ["ambiguous identity", { identity: "ambiguous" }],
    ["wrong bundle version", { info: "version" }],
    ["missing notary credentials", { credential: "missing" }],
    ["malformed notary credentials response", { credential: "malformed" }],
    ["invalid vendor signature", { vendor: "invalid" }],
    ["wrong vendor team", { vendor: "wrong-team" }],
    ["vendor entitlement mismatch", { vendor: "changed-entitlements" }],
    ["vendor debug entitlement", { vendor: "debug" }],
    ["vendor unsigned-memory entitlement", { vendor: "unsigned-memory" }],
    ["hardened runtime missing", { runtime: true }],
    ["app entitlement mismatch", { appEntitlements: true }],
    ["resource tampering", { tamper: "resource" }],
    ["vendor tampering", { tamper: "vendor" }],
    ["notary rejected", { notary: "Invalid" }],
    ["notary pending", { notary: "In Progress" }],
    ["notary malformed", { notary: "malformed" }],
    ["notary missing status", { notary: "missing-status" }],
    ["notary missing ID", { notary: "missing-id" }],
    ["DMG notary rejected", { notary: "Invalid", notaryNumber: 2 }],
    ["notary log warning", { notaryLog: "warning" }],
    ["malformed notary log", { notaryLog: "malformed" }],
    ["staple command failure", { stapler: "staple" }],
    ["staple validation failure", { stapler: "validate" }],
    ["Gatekeeper rejection", { gatekeeper: true }],
  ] as const)("fails closed on %s", async (_label, failure) => {
    const { config } = await fixture();
    const { run, calls } = commandFixture(failure);
    await expect(executeRelease(config, { run, env: {} })).rejects.toThrow();
    await expect(readFile(config.output)).rejects.toMatchObject({ code: "ENOENT" });
    const mustAbortBeforeSigning =
      "vendor" in failure || "identity" in failure || "credential" in failure || "info" in failure;
    expect(!mustAbortBeforeSigning || !calls.some(({ args }) => args.includes("--force"))).toBe(
      true,
    );
  });

  it.each(["ditto", "codesign", "plutil", "security", "xcrun", "hdiutil", "spctl"])(
    "does not produce an installer when %s fails",
    async (command) => {
      const { config } = await fixture();
      const { run } = commandFixture({ command });
      await expect(executeRelease(config, { run, env: {} })).rejects.toThrow();
      await expect(readFile(config.output)).rejects.toMatchObject({ code: "ENOENT" });
    },
  );
});
