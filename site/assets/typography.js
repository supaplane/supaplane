function setFontParameter(url, font) {
  if (font === "mona") url.searchParams.set("font", "mona");
  else url.searchParams.delete("font");
}

function applyFont(font) {
  document.documentElement.dataset.uiFont = font;
  const embeddedRoot = document.querySelector(".live-workbench")?.contentDocument?.documentElement;
  if (embeddedRoot) embeddedRoot.dataset.uiFont = font;
  for (const link of document.querySelectorAll("a[href]")) {
    if (link.getAttribute("href").startsWith("#")) continue;
    const url = new URL(link.href);
    if (url.origin !== location.origin || !url.pathname.endsWith("/index.html")) continue;
    setFontParameter(url, font);
    if (link.search !== url.search) link.search = url.search;
  }
}

const parentFont = window.frameElement?.ownerDocument.documentElement.dataset.uiFont;
const requested = new URL(location.href).searchParams.get("font");
const font = (parentFont ?? requested) === "mona" ? "mona" : "system";
applyFont(font);

const select = document.getElementById("interface-font");
if (select) {
  select.value = font;
  select.closest("label").hidden = false;
  select.addEventListener("change", () => {
    applyFont(select.value);
    const url = new URL(location.href);
    setFontParameter(url, select.value);
    history.replaceState(history.state, "", url);
  });
}

export {};
