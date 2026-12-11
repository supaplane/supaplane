import { platforms } from "./download-catalog.js";

function detectPlatform() {
  const agent = navigator.userAgent;
  const os = navigator.userAgentData?.platform || navigator.platform;
  if (/android/i.test(agent)) return "android";
  if (/iphone|ipad|ipod/i.test(agent) || (/mac/i.test(os) && navigator.maxTouchPoints > 1)) {
    return "ios";
  }
  if (/mac/i.test(os)) return "macos";
  if (/win/i.test(os)) return "windows";
  if (/linux/i.test(os)) return "linux";
  return null;
}

const detected = detectPlatform();

const best = document.querySelector("[data-recommended]");
if (detected) {
  for (const link of document.querySelectorAll("[data-download-home]")) {
    link.querySelector("span").textContent = `Download for ${platforms[detected].name}`;
  }
}
if (best && detected) {
  const choice = document.querySelector(`a[data-download="${detected}"]`);
  best.querySelector("span").textContent = `Download ${platforms[detected].name} source`;
  best.href = choice.href;
  best.dataset.download = detected;
}
const storageKey = "supaplane-download";
for (const link of document.querySelectorAll("a[data-download]")) {
  link.addEventListener("click", (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    try {
      sessionStorage.setItem(storageKey, link.dataset.download);
    } catch {
      /* The receipt also has a direct archive link. */
    }
  });
}
const archiveLink = document.getElementById("archive");
const key = new URLSearchParams(location.search).get("platform");
if (archiveLink && key && Object.hasOwn(platforms, key)) {
  const target = platforms[key];
  const setup = document.getElementById("target-setup");
  setup.hidden = false;
  setup.querySelector("p").textContent =
    `Then run the ${target.name} development command from the project root:`;
  setup.querySelector("code").textContent = target.command;
  document.querySelector(".receipt-summary").textContent =
    `You chose ${target.name}. Your download is the Supaplane source ZIP.`;
  try {
    const requested = sessionStorage.getItem(storageKey);
    sessionStorage.removeItem(storageKey);
    if (requested === key) archiveLink.click();
  } catch {
    /* Users can download explicitly when storage is disabled. */
  }
}
