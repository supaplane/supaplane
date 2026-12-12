const frameworks = "Contents/Frameworks";
const electron = `${frameworks}/Electron Framework.framework/Versions/A`;
export const vendorPath =
  "Contents/Resources/app/node_modules/@anthropic-ai/claude-agent-sdk-darwin-arm64/claude";

export const machos = [
  { path: "Contents/MacOS/Supaplane", role: "app" },
  { path: vendorPath, role: "vendor" },
  {
    path: `${electron}/Electron Framework`,
    role: "framework",
    id: "com.github.Electron.framework",
  },
  { path: `${electron}/Libraries/libEGL.dylib`, role: "library", suffix: "libEGL" },
  { path: `${electron}/Libraries/libGLESv2.dylib`, role: "library", suffix: "libGLESv2" },
  { path: `${electron}/Libraries/libffmpeg.dylib`, role: "library", suffix: "libffmpeg" },
  {
    path: `${electron}/Libraries/libvk_swiftshader.dylib`,
    role: "library",
    suffix: "libvk-swiftshader",
  },
  { path: `${electron}/Helpers/chrome_crashpad_handler`, role: "tool", suffix: "crashpad" },
  {
    path: `${frameworks}/ReactiveObjC.framework/Versions/A/ReactiveObjC`,
    role: "framework",
    id: "com.electron.reactive",
  },
  {
    path: `${frameworks}/Squirrel.framework/Versions/A/Squirrel`,
    role: "framework",
    id: "com.github.Squirrel",
  },
  {
    path: `${frameworks}/Squirrel.framework/Versions/A/Resources/ShipIt`,
    role: "tool",
    suffix: "shipit",
  },
  {
    path: `${frameworks}/Mantle.framework/Versions/A/Mantle`,
    role: "framework",
    id: "org.mantle.Mantle",
  },
  ...["", " (GPU)", " (Plugin)", " (Renderer)"].map((suffix) => ({
    path: `${frameworks}/Supaplane Helper${suffix}.app/Contents/MacOS/Supaplane Helper${suffix}`,
    role: "helper",
    suffix: suffix ? `.helper.${suffix.slice(2, -1)}` : ".helper",
  })),
];

export const bundles = [
  {
    path: `${frameworks}/Electron Framework.framework`,
    role: "framework",
    id: "com.github.Electron.framework",
  },
  { path: `${frameworks}/ReactiveObjC.framework`, role: "framework", id: "com.electron.reactive" },
  { path: `${frameworks}/Squirrel.framework`, role: "framework", id: "com.github.Squirrel" },
  { path: `${frameworks}/Mantle.framework`, role: "framework", id: "org.mantle.Mantle" },
  ...["", " (GPU)", " (Plugin)", " (Renderer)"].map((suffix) => ({
    path: `${frameworks}/Supaplane Helper${suffix}.app`,
    role: "helper",
    suffix: suffix ? `.helper.${suffix.slice(2, -1)}` : ".helper",
  })),
];

export const executableResources = [
  "Contents/Resources/app/node_modules/pino/bin.js",
  "Contents/Resources/app/node_modules/pino/inc-version.sh",
  "Contents/Resources/app/node_modules/pino/test/fixtures/ts/transpile.cjs",
  "Contents/Resources/app/node_modules/@anthropic-ai/sdk/bin/cli",
  "Contents/Resources/app/node_modules/pino-pretty/bin.js",
  "Contents/Resources/app/node_modules/thread-stream/test/ts/transpile.sh",
  "Contents/Resources/app/node_modules/pino-abstract-transport/.husky/pre-commit",
  "Contents/Resources/app/node_modules/cross-spawn/node_modules/which/bin/node-which",
  ...[
    "LICENSE",
    "index.js",
    "benchmarks/remove.js",
    "benchmarks/no__proto__.js",
    "benchmarks/ignore.js",
    "benchmarks/throw.js",
  ].map((name) => `Contents/Resources/app/node_modules/secure-json-parse/${name}`),
];
