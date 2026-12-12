export function detectPlatform() {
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
