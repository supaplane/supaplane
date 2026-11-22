import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, open, readdir, readlink, realpath } from "node:fs/promises";
import path from "node:path";
import { bundles, executableResources, machos } from "./policy.mjs";

export class SigningPreparationError extends Error {
  constructor(message) {
    super(message);
    this.name = "SigningPreparationError";
  }
}

const fail = (message) => {
  throw new SigningPreparationError(message);
};
const machoMagic = new Set([
  "feedface",
  "cefaedfe",
  "feedfacf",
  "cffaedfe",
  "cafebabe",
  "bebafeca",
  "cafebabf",
  "bfbafeca",
]);

async function digestFile(file) {
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(file)) digest.update(chunk);
  return digest.digest("hex");
}

function within(root, target) {
  const relative = path.relative(root, target);
  return (
    relative === "" ||
    (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative))
  );
}

export async function inventoryBundle(app) {
  const root = await realpath(app);
  if (!root.endsWith(".app") || !(await lstat(root)).isDirectory())
    fail("Input must be an app bundle");
  const expectedMachos = new Set(machos.map((item) => item.path));
  const expectedBundles = new Set(bundles.map((item) => item.path));
  const expectedExecutables = new Set(executableResources);
  const foundMachos = new Set();
  const foundBundles = new Set();
  const foundExecutables = new Set();
  const entries = [];

  async function visit(directory, relative = "") {
    for (const name of (await readdir(directory)).sort()) {
      const absolute = path.join(directory, name);
      const item = relative ? `${relative}/${name}` : name;
      const stat = await lstat(absolute);
      if (stat.isSymbolicLink()) {
        const target = await readlink(absolute);
        if (path.isAbsolute(target)) fail(`Absolute symlink: ${item}`);
        let resolved;
        try {
          resolved = await realpath(absolute);
        } catch {
          fail(`Broken or cyclic symlink: ${item}`);
        }
        if (!within(root, resolved)) fail(`Symlink escapes bundle: ${item}`);
        entries.push({ path: item, type: "link", target });
      } else if (stat.isDirectory()) {
        if (item.endsWith(".app") || item.endsWith(".framework")) {
          if (!expectedBundles.has(item)) fail(`Unaccounted code bundle: ${item}`);
          foundBundles.add(item);
        }
        entries.push({ path: item, type: "directory", mode: stat.mode & 0o777 });
        await visit(absolute, item);
      } else if (stat.isFile()) {
        if (stat.nlink !== 1) fail(`Hard-linked file: ${item}`);
        const handle = await open(absolute, "r");
        const header = Buffer.alloc(8);
        try {
          await handle.read(header, 0, 8, 0);
        } finally {
          await handle.close();
        }
        const isMacho = machoMagic.has(header.subarray(0, 4).toString("hex"));
        if (isMacho) {
          if (header.readUInt32LE(0) !== 0xfeedfacf || header.readUInt32LE(4) !== 0x0100000c)
            fail(`Unsupported Mach-O architecture: ${item}`);
          if (!expectedMachos.has(item)) fail(`Unaccounted Mach-O: ${item}`);
          foundMachos.add(item);
        } else if (stat.mode & 0o111) {
          if (!expectedExecutables.has(item)) fail(`Unaccounted executable: ${item}`);
          foundExecutables.add(item);
        }
        entries.push({
          path: item,
          type: isMacho ? "macho" : "file",
          mode: stat.mode & 0o777,
          size: stat.size,
          sha256: await digestFile(absolute),
        });
      } else {
        fail(`Unsupported filesystem entry: ${item}`);
      }
    }
  }
  await visit(root);
  for (const [expected, found, label] of [
    [expectedMachos, foundMachos, "Mach-O"],
    [expectedBundles, foundBundles, "code bundle"],
    [expectedExecutables, foundExecutables, "executable resource"],
  ]) {
    for (const item of expected) if (!found.has(item)) fail(`Missing ${label}: ${item}`);
  }
  const digest = createHash("sha256").update(JSON.stringify(entries)).digest("hex");
  return { root, digest, entries };
}

function isSignatureEntry(item) {
  const allowed = [
    "Contents/_CodeSignature",
    ...bundles.map(({ path: code, role }) =>
      role === "framework"
        ? `${code}/Versions/A/_CodeSignature`
        : `${code}/Contents/_CodeSignature`,
    ),
  ];
  return allowed.some((directory) => item === directory || item === `${directory}/CodeResources`);
}

export function assertResourceIntegrity(before, after, { stapled = false } = {}) {
  const filtered = (entries) =>
    entries.filter(
      (entry) =>
        entry.type !== "macho" &&
        !isSignatureEntry(entry.path) &&
        !(stapled && entry.path === "Contents/CodeResources"),
    );
  if (JSON.stringify(filtered(before.entries)) !== JSON.stringify(filtered(after.entries)))
    fail("Bundle resources or symlinks changed during signing");
  const oldMachos = new Map(
    before.entries
      .filter((entry) => entry.type === "macho")
      .map((entry) => [entry.path, entry.mode]),
  );
  const newMachos = new Map(
    after.entries
      .filter((entry) => entry.type === "macho")
      .map((entry) => [entry.path, entry.mode]),
  );
  if (JSON.stringify([...oldMachos]) !== JSON.stringify([...newMachos]))
    fail("Mach-O inventory changed during signing");
  const vendorBefore = before.entries.find(
    (entry) => entry.path === machos.find((item) => item.role === "vendor").path,
  );
  const vendorAfter = after.entries.find((entry) => entry.path === vendorBefore.path);
  if (vendorBefore.sha256 !== vendorAfter.sha256)
    fail("Third-party executable changed during signing");
}
