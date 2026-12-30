import { chmodSync, existsSync } from "node:fs";

// Bun installs node-pty's macOS prebuilt helper without its executable bit.
if (process.platform === "darwin") {
  const root = import.meta.resolve("node-pty");
  const helper = new URL(`../prebuilds/darwin-${process.arch}/spawn-helper`, root);
  if (existsSync(helper)) chmodSync(helper, 0o755);
}
