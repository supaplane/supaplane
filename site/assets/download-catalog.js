// The official release contains the whole source tree and has no attached installers.
export const release = "2026.12.08";
export const archive = `https://github.com/supaplane/supaplane/archive/refs/tags/${release}.zip`;
export const platforms = {
  macos: {
    name: "macOS",
    kind: "Desktop",
    note: "Build the Electron desktop app on your Mac.",
    command: "mise run dev-all",
  },
  windows: {
    name: "Windows",
    kind: "Desktop",
    note: "Desktop source and development setup.",
    command: "mise run dev-all",
  },
  linux: {
    name: "Linux",
    kind: "Desktop",
    note: "Run the desktop workbench on your own machine.",
    command: "mise run dev-all",
  },
  ios: {
    name: "iOS",
    kind: "Mobile",
    note: "Build for iPhone with Xcode on a Mac.",
    command: "bun run build:app\nbun run --cwd packages/app ios",
  },
  android: {
    name: "Android",
    kind: "Mobile",
    note: "Build with the Android SDK and an emulator or device.",
    command: "bun run build:app\nbun run --cwd packages/app android",
  },
  cli: {
    name: "CLI",
    kind: "Terminal",
    note: "Use the command line on the machine running the daemon.",
    command: "bun run build\nbun packages/cli/src/index.ts --help",
  },
};
