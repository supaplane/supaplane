import { spawn } from "node:child_process";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const args = process.argv.slice(2);
const value = (flag, fallback) => {
  const index = args.indexOf(flag);
  if (index === -1) {
    return fallback;
  }
  if (!args[index + 1] || args[index + 1].startsWith("--")) {
    throw new Error(`${flag} requires a value`);
  }
  return args[index + 1];
};
const arch = value("--arch", process.arch);
const output = path.resolve(value("--out", path.join(root, "dist", "desktop")));
const directoryOnly = args.includes("--dir");
const archiveTarget = value("--target", "");
if (process.platform !== "darwin" || !["arm64", "x64"].includes(arch)) {
  throw new Error("Desktop packaging currently supports macOS arm64 or x64 only");
}
if (!["", "dmg", "zip"].includes(archiveTarget) || (directoryOnly && archiveTarget)) {
  throw new Error("Choose --dir or --target dmg|zip");
}

const run = (command, commandArgs, options = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, commandArgs, { stdio: "inherit", ...options });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`${command} failed: ${signal ?? code}`));
      }
    });
  });
const json = async (file) => JSON.parse(await readFile(file, "utf8"));
const writeJson = (file, object) => writeFile(file, `${JSON.stringify(object, null, 2)}\n`);
const temporary = await mkdtemp(path.join(os.tmpdir(), "supaplane-desktop-"));
const workspace = path.join(temporary, "workspace");
const app = path.join(temporary, "app");

try {
  await mkdir(workspace, { recursive: true });
  for (const file of ["package.json", "bun.lock", "tsconfig.base.json"]) {
    await cp(path.join(root, file), path.join(workspace, file));
  }
  await cp(path.join(root, "brand", "mark"), path.join(workspace, "brand", "mark"), {
    recursive: true,
  });
  await cp(path.join(root, "docs"), path.join(workspace, "docs"), { recursive: true });
  const packageNames = [];
  for (const entry of await readdir(path.join(root, "packages"), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const source = path.join(root, "packages", entry.name);
    try {
      if (!(await stat(path.join(source, "package.json"))).isFile()) continue;
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }
    packageNames.push(entry.name);
    await cp(source, path.join(workspace, "packages", entry.name), {
      recursive: true,
      filter: (file) =>
        !path
          .relative(source, file)
          .split(path.sep)
          .some((part) =>
            ["node_modules", "dist", ".expo", "ios", "android", "target"].includes(part),
          ),
    });
  }
  await run("bun", ["install", "--frozen-lockfile", "--ignore-scripts"], { cwd: workspace });
  await run("bun", ["run", "build:desktop"], { cwd: workspace });
  await run("bun", ["run", "--cwd", "packages/desktop", "build:electron"], { cwd: workspace });

  await mkdir(path.join(app, "packages"), { recursive: true });
  for (const file of ["package.json", "bun.lock"]) {
    await cp(path.join(workspace, file), path.join(app, file));
  }
  await cp(path.join(root, "LICENSE"), path.join(app, "LICENSE"));
  for (const name of packageNames) {
    const target = path.join(app, "packages", name);
    await mkdir(target, { recursive: true });
    await cp(
      path.join(workspace, "packages", name, "package.json"),
      path.join(target, "package.json"),
    );
  }
  await run(
    "bun",
    [
      "install",
      "--frozen-lockfile",
      "--ignore-scripts",
      "--production",
      "--linker=hoisted",
      "--filter",
      "@echohello/desktop",
      `--cpu=${arch}`,
      "--os=darwin",
    ],
    { cwd: app },
  );

  for (const name of ["desktop", "web"]) {
    await cp(
      path.join(workspace, "packages", name, "dist"),
      path.join(app, "packages", name, "dist"),
      { recursive: true },
    );
  }
  const scope = path.join(app, "node_modules", "@echohello");
  for (const name of ["desktop", "server", "client", "protocol"]) {
    await rm(path.join(scope, name), { recursive: true, force: true });
  }
  for (const name of ["server", "client", "protocol"]) {
    const target = path.join(scope, name);
    await mkdir(target, { recursive: true });
    await cp(path.join(workspace, "packages", name, "dist"), path.join(target, "dist"), {
      recursive: true,
    });
    const manifest = await json(path.join(workspace, "packages", name, "package.json"));
    if (name === "client") {
      manifest.main = "./dist/index.js";
      manifest.types = "./dist/index.d.ts";
      manifest.exports = { ".": "./dist/index.js" };
    }
    await writeJson(path.join(target, "package.json"), manifest);
  }
  const rootManifest = await json(path.join(workspace, "package.json"));
  await writeJson(path.join(app, "package.json"), {
    name: "supaplane-desktop",
    productName: "Supaplane",
    version: rootManifest.version,
    description: rootManifest.description,
    license: rootManifest.license,
    author: "echohello-dev",
    type: "module",
    main: "packages/desktop/dist/main.js",
  });
  await rm(path.join(app, "node_modules", ".bin"), { recursive: true, force: true });

  const config = await json(path.join(root, "packages", "desktop", "electron-builder.json"));
  config.directories = { app, output };
  config.mac.icon = path.join(root, "brand", "tiles", "supaplane-charcoal-1024.png");
  config.extraResources = [{ from: path.join(app, "node_modules"), to: "app/node_modules" }];
  const electronManifest = await json(
    await realpath(
      path.join(root, "packages", "desktop", "node_modules", "electron", "package.json"),
    ),
  );
  config.electronVersion = electronManifest.version;
  const configPath = path.join(temporary, "electron-builder.json");
  await writeJson(configPath, config);
  await mkdir(output, { recursive: true });
  const env = { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: "false" };
  for (const key of Object.keys(env)) {
    if (
      (key.startsWith("CSC_") && key !== "CSC_IDENTITY_AUTO_DISCOVERY") ||
      key.startsWith("APPLE_") ||
      key.startsWith("WIN_CSC_") ||
      ["GH_TOKEN", "GITHUB_TOKEN"].includes(key)
    ) {
      delete env[key];
    }
  }
  const builder = path.join(
    root,
    "packages",
    "desktop",
    "node_modules",
    ".bin",
    "electron-builder",
  );
  await run(
    builder,
    [
      "--projectDir",
      app,
      "--config",
      configPath,
      "--mac",
      ...(archiveTarget ? [archiveTarget] : []),
      `--${arch}`,
      ...(directoryOnly ? ["--dir"] : []),
      "--publish",
      "never",
    ],
    { cwd: root, env },
  );
  console.log(`Unsigned desktop output: ${output}`);
} finally {
  await rm(temporary, { recursive: true, force: true });
}
