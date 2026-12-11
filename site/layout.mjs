export const repository = "https://github.com/supaplane/supaplane";

export const workbenchLayouts = {
  spotlight: "Spotlight",
  carousel: "Carousel",
  orbit: "Orbit",
  dock: "Dock",
  sheet: "Logo Sheet",
};

export const heroLayouts = {
  home: "Carousel",
  ...workbenchLayouts,
  handoff: "Handoff",
  sessions: "Session Index",
  note: "Field Note",
};

export const routes = {
  home: "index.html",
  ...Object.fromEntries(
    Object.keys(workbenchLayouts).map((key) => [key, `workbench-studies/${key}/index.html`]),
  ),
  handoff: "heroes/handoff/index.html",
  sessions: "heroes/sessions/index.html",
  note: "heroes/note/index.html",
  downloads: "downloads/index.html",
  thanks: "downloads/thanks/index.html",
  pricing: "pricing/index.html",
  desktop: "apps/desktop/index.html",
  desktopLight: "apps/desktop/light/index.html",
  ios: "apps/ios/index.html",
  iosSessions: "apps/ios/sessions/index.html",
  iosConnect: "apps/ios/connect/index.html",
  docs: "docs/index.html",
  quickstart: "docs/quickstart/index.html",
  harnesses: "docs/harnesses/index.html",
  architecture: "docs/architecture/index.html",
  troubleshooting: "docs/troubleshooting/index.html",
};

export const guides = [
  ["quickstart", "Quickstart", "Build from source and open the local web workbench."],
  [
    "harnesses",
    "Connect a harness",
    "Set up Claude Code, OpenCode, Grok Build or a compatible ACP harness.",
  ],
  ["architecture", "Architecture", "Understand the daemon, clients, sessions and worktrees."],
  ["troubleshooting", "Troubleshooting", "Check the daemon, renderer ports and provider setup."],
];

function currentPage(active, id) {
  return active === id ? ' aria-current="page"' : "";
}

export function linkTo(prefix, id) {
  return prefix + routes[id];
}

export function guideIndex(prefix) {
  return `<ol class="guide-index">
    ${guides
      .map(
        ([id, title, description]) => `<li><a href="${linkTo(prefix, id)}">
      <strong>${title}</strong><span>${description}</span><b aria-hidden="true">↗</b>
    </a></li>`,
      )
      .join("")}
  </ol>`;
}

const navIcons = {
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
  star: '<path d="m12 3 2.8 5.8 6.4.9-4.6 4.5 1.1 6.3-5.7-3-5.7 3 1.1-6.3-4.6-4.5 6.4-.9Z"/>',
  pricing: '<path d="M3 3h7l10 10-7 7L3 10Z"/><circle cx="7" cy="7" r="1"/>',
  docs: '<path d="M12 5c-3-2-6-2-9-1v14c3-1 6-1 9 1 3-2 6-2 9-1V4c-3-1-6-1-9 1Zm0 0v14"/>',
  source:
    '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="6" r="2"/><path d="M6 7v10m0-4h5a7 7 0 0 0 7-5"/>',
};

export function navIcon(name) {
  return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${navIcons[name]}</svg>`;
}

export function downloadAction(prefix) {
  return `<a class="start-link" data-download-home href="${linkTo(prefix, "downloads")}">${navIcon("download")}<span>Download Supaplane</span></a>`;
}

function brandLink(prefix) {
  return `<a class="brand" href="${linkTo(prefix, "home")}"><img src="${prefix}assets/app-icon.svg" width="44" height="44" alt="">Supaplane</a>`;
}

function starBadge(count) {
  const threshold = 100;
  const thousand = 1000;
  if (!Number.isSafeInteger(count) || count <= threshold) return "";
  const label = count < thousand ? count : `${Math.floor(count / thousand)}k+`;
  return `<span class="star-badge">${navIcon("star")}<span aria-hidden="true">${label}</span><span class="sr-only">${count} stars</span></span>`;
}

function footer(prefix, id) {
  const groups = [
    [
      "Product",
      [
        ["home", "Overview"],
        ["desktop", "Desktop app"],
        ["ios", "Mobile app"],
        ["downloads", "Downloads"],
        ["pricing", "Pricing"],
      ],
    ],
    ["Guides", guides.map(([key, title]) => [key, title])],
    [
      "Project",
      [
        [repository, "GitHub"],
        [`${repository}/releases`, "Releases"],
        [`${repository}/issues`, "Issues"],
      ],
    ],
  ];
  return `<footer class="site-footer"><div class="frame footer-inner">
    <div class="footer-map"><div class="footer-brand">${brandLink(prefix)}<p>Work across agent sessions, review their changes and pick up the same thread on your phone.</p></div>
    ${groups.map(([group, entries]) => `<nav aria-label="Footer ${group}"><h2>${group}</h2><ul>${entries.map(([key, name]) => `<li><a href="${key.startsWith("https:") ? key : linkTo(prefix, key)}"${currentPage(id, key)}>${name}</a></li>`).join("")}</ul></nav>`).join("")}</div>
    <div class="footer-base"><a href="${repository}/blob/main/LICENSE">Open source · Apache 2.0</a><label class="type-choice" hidden>Interface font
    <select id="interface-font"><option value="system">System (default)</option><option value="mona">Mona Sans</option></select></label></div>
    </div></footer>`;
}

export function siteLayout({ id, title, description, prefix, favicon, stars, content }) {
  const isDocs = id === "docs" || guides.some(([key]) => key === id);
  const product = ["downloads", "thanks", "pricing"].includes(id);
  const isLaunch = Object.hasOwn(heroLayouts, id);

  const pageTitle =
    id === "home"
      ? "Supaplane · A shared desk for your agents"
      : `${heroLayouts[id] ?? title} · Supaplane`;
  let bodyClass = id;
  if (isLaunch) bodyClass = "home";
  if (isDocs) bodyClass = "docs";

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="${description}">
  <title>${pageTitle}</title>
  <link rel="icon" href="${favicon}" type="image/svg+xml">
  <script type="module" src="${prefix}assets/typography.js"></script>
  <link rel="stylesheet" href="${prefix}assets/typography.css">
  <link rel="stylesheet" href="${prefix}assets/fold-tokens.css">
  <link rel="stylesheet" href="${prefix}assets/site.css">
  ${isDocs || isLaunch || product ? "" : `<link rel="stylesheet" href="${prefix}assets/apps.css">`}
  ${product ? `<link rel="stylesheet" href="${prefix}assets/product.css">` : ""}
  ${isLaunch || ["downloads", "thanks"].includes(id) ? `<script type="module" src="${prefix}assets/downloads.js"></script>` : ""}
  ${isLaunch ? `<link rel="stylesheet" href="${prefix}assets/home.css"><link rel="stylesheet" href="${prefix}assets/launch.css"><link rel="stylesheet" href="${prefix}assets/harness-display.css"><script type="module" src="${prefix}assets/home.js"></script>` : ""}
</head>
<body class="${bodyClass}" data-theme="light">
  <a class="skip" href="#main">Skip to content</a>
  <header class="site-header frame">
    ${brandLink(prefix)}
    <nav aria-label="Main navigation">
      <a href="${linkTo(prefix, "pricing")}"${currentPage(id, "pricing")}>${navIcon("pricing")}Pricing</a>
      <a href="${linkTo(prefix, "docs")}"${isDocs ? ' aria-current="location"' : ""}>${navIcon("docs")}Docs</a>
      <a href="${repository}">${navIcon("source")}<span>GitHub</span>${starBadge(stars)}</a>
    </nav>
  </header>
    ${
      isLaunch && id !== "home"
        ? `<nav class="frame layout-review" aria-label="Workbench layouts"><span>Workbench layouts</span>${Object.entries(
            workbenchLayouts,
          )
            .map(
              ([key, name]) =>
                `<a href="${linkTo(prefix, key)}"${currentPage(id, key)}>${name}</a>`,
            )
            .join("")}</nav>`
        : ""
    }
  <main id="main" tabindex="-1">${content}</main>
  ${footer(prefix, id)}
</body>
</html>
`;
}

export function docsLayout(prefix, id, { heading, intro, sections }) {
  return `<div class="docs-grid frame">
    <nav class="docs-nav" aria-label="Documentation">
      <a class="kicker" href="${linkTo(prefix, "docs")}"${currentPage(id, "docs")}>Documentation</a>
      <ul>${guides.map(([key, title]) => `<li><a href="${linkTo(prefix, key)}"${currentPage(id, key)}>${title}</a></li>`).join("")}</ul>
    </nav>
    <article class="docs-article">
      <h1>${heading}</h1>
      <p class="docs-lead">${intro}</p>
      ${sections
        .map(
          ([key, title, body]) => `<section aria-labelledby="${key}">
        <h2 id="${key}">${title}</h2>${body}
      </section>`,
        )
        .join("")}
    </article>
    <nav class="docs-outline" aria-label="On this page">
      <p class="kicker">On this page</p>
      <ul>${sections.map(([key, title]) => `<li><a href="#${key}">${title}</a></li>`).join("")}</ul>
    </nav>
  </div>`;
}
