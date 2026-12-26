#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import { SigningPreparationError } from "./signing/inventory.mjs";
import { executeRelease, planRelease } from "./signing/release.mjs";

const options = {
  "--app": "app",
  "--output": "output",
  "--bundle-id": "bundleId",
  "--version": "version",
  "--team-id": "teamId",
  "--identity": "identity",
  "--notary-profile": "notaryProfile",
  "--notary-keychain": "notaryKeychain",
  "--vendor-team-id": "vendorTeam",
  "--inventory-sha256": "inventoryDigest",
  "--vendor-entitlements-sha256": "vendorEntitlementsDigest",
};

export async function runCli(args, env = process.env, runners = {}) {
  const [mode, ...rest] = args;
  if (!["plan", "execute"].includes(mode))
    throw new SigningPreparationError("Choose explicit plan or execute mode");
  const values = {};
  for (let index = 0; index < rest.length; index += 2) {
    const key = options[rest[index]];
    const value = rest[index + 1];
    if (!key || !value || value.startsWith("--") || Object.hasOwn(values, key))
      throw new SigningPreparationError("Unknown, repeated, or missing option");
    values[key] = value;
  }
  if (mode === "plan") {
    if (Object.keys(values).length !== 1 || !values.app)
      throw new SigningPreparationError("Plan accepts only --app with an absolute path");
    if (!values.app.startsWith("/"))
      throw new SigningPreparationError("Plan requires an absolute app path");
    return (runners.plan ?? planRelease)(values.app);
  }
  return (runners.execute ?? executeRelease)({ ...values, mode }, { env });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await runCli(process.argv.slice(2));
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } catch (error) {
    process.stderr.write(
      `${error instanceof SigningPreparationError ? error.message : "Signing preparation failed"}\n`,
    );
    process.exitCode = 1;
  }
}
