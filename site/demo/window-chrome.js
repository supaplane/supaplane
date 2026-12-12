import { detectPlatform } from "../assets/platform.js";

const platform = detectPlatform();
if (platform === "macos" || platform === "windows" || platform === "linux") {
  document.documentElement.dataset.windowPlatform = platform;
}
