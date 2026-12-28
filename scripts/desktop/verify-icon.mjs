import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const exec = promisify(execFile);

export const verifyIcon = async (bundle, source) => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "supaplane-icon-check-"));
  try {
    const { stdout } = await exec("/usr/libexec/PlistBuddy", [
      "-c",
      "Print CFBundleIconFile",
      path.join(bundle, "Contents/Info.plist"),
    ]);
    const name = stdout.trim();
    if (!name || path.basename(name) !== name) throw new Error("Invalid bundle icon name");
    const iconset = path.join(temporary, "icon.iconset");
    await exec("/usr/bin/iconutil", [
      "-c",
      "iconset",
      path.join(bundle, "Contents/Resources", name),
      "-o",
      iconset,
    ]);
    const sourceBmp = path.join(temporary, "source.bmp");
    const bundleBmp = path.join(temporary, "bundle.bmp");
    await Promise.all([
      exec("/usr/bin/sips", ["-s", "format", "bmp", source, "--out", sourceBmp]),
      exec("/usr/bin/sips", [
        "-s",
        "format",
        "bmp",
        path.join(iconset, "icon_512x512@2x.png"),
        "--out",
        bundleBmp,
      ]),
    ]);
    const [expected, actual] = await Promise.all([readFile(sourceBmp), readFile(bundleBmp)]);
    if (expected.readInt32LE(18) !== 1024 || Math.abs(expected.readInt32LE(22)) !== 1024) {
      throw new Error("Source icon must be 1024 by 1024 pixels");
    }
    if (
      expected.readInt32LE(18) !== actual.readInt32LE(18) ||
      expected.readInt32LE(22) !== actual.readInt32LE(22) ||
      expected.readUInt16LE(28) !== actual.readUInt16LE(28)
    ) {
      throw new Error("Bundle icon dimensions differ from source");
    }
    const pixels = (bmp) => bmp.subarray(bmp.readUInt32LE(10));
    if (!pixels(expected).equals(pixels(actual)))
      throw new Error("Bundle icon pixels differ from source");
    console.log("Verified packaged icon pixels match the canonical source.");
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
};

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const [, , bundle, source] = process.argv;
  if (!bundle || !source)
    throw new Error(
      "Usage: node scripts/desktop/verify-icon.mjs /path/to/Supaplane.app /path/to/icon.png",
    );
  await verifyIcon(path.resolve(bundle), path.resolve(source));
}
