import { linkTo } from "./layout.mjs";

const desktop = {
  key: "desktop",
  title: "Desktop workbench",
  platform: "macOS · Electron",
  width: 2688,
  height: 1676,
  screens: [
    {
      key: "desktop",
      label: "Dark theme",
      file: "desktop-dark",
      description:
        "The Atlas workspace has two sessions. The selected session shows the prompt, a file read and a table of routes from Lisbon.",
    },
    {
      key: "desktopLight",
      label: "Light theme",
      file: "desktop-light",
      description:
        "The same Atlas session in the desktop app’s light theme. The inspector shows its workspace, branch and session details.",
    },
  ],
};

const ios = {
  key: "ios",
  title: "iPhone app",
  platform: "iOS · Development build 4",
  width: 1206,
  height: 2622,
  screens: [
    {
      key: "iosConnect",
      label: "Connection",
      file: "ios-connect",
      description:
        "Enter the address of the computer running the daemon. The captured build also shows fields for a daemon token and a connection name.",
    },
    {
      key: "iosSessions",
      label: "Sessions",
      file: "ios-sessions",
      description:
        "The phone lists a sample workspace from its connected daemon, with the session name and idle state.",
    },
    {
      key: "ios",
      label: "Conversation",
      file: "ios-conversation",
      description:
        "An open session with the keyboard up. The draft stays in the composer below the sample conversation.",
    },
  ],
};

function captureSrc(prefix, file) {
  return `${prefix}assets/apps/${file}.webp`;
}

// Fragment targets sit at the top of the desktop demo so native navigation also scrolls it into view.
export const chapterAnchors = {
  Orchestration: "atlas-orchestration",
  Import: "atlas-import",
  "Code review": "atlas-code-review",
  "Pull requests": "atlas-pull-requests",
};

export function desktopDemo(prefix) {
  return `<section class="desktop-demo" id="apps" aria-labelledby="apps-title">
    ${Object.entries(chapterAnchors)
      .map(([name, id]) => `<div id="${id}" data-atlas-chapter="${name}"></div>`)
      .join("")}
    <div class="demo-toolbar"><h2 id="apps-title">Try the desktop app</h2></div>
    <div class="desktop-capture">
      <span class="greeter" aria-hidden="true"><img src="${prefix}assets/classic-wave.png" alt=""></span>
      <a class="desktop-still" href="${linkTo(prefix, "desktop")}"><img src="${captureSrc(prefix, "desktop-dark")}" width="2688" height="1676" alt="Explore the desktop app, showing a file read in the Atlas workspace"></a>
      <iframe class="live-workbench" title="Interactive Supaplane desktop app with sample data" src="${prefix}workbench/index.html"></iframe>
    </div>
    <p class="desk-caption">Watch the cursor or take over with a click. <a id="session-import" href="#${chapterAnchors.Import}">Try importing a session</a> from a harness or another workbench. The desktop tour uses sample agents, hosts, checks and plugin output. In <strong>Atlas</strong>, expand <strong>Edit src/route-label.js</strong> to inspect the proposed change. Then <a href="#iphone">request a revision from the iPhone below</a>.</p>
  </section>`;
}

export function phoneTour(prefix) {
  return `<section class="mobile-chapter" id="iphone" aria-labelledby="phone-title">
    <div class="frame pocket-spread">
      <div class="pocket-story"><h2 id="phone-title">Step away.<br><em>Keep the thread.</em></h2>
        <p>Your computer keeps the worktree and runs the agent. Your iPhone lets you read what happened and send the next instruction.</p>
        <div class="pocket-task"><h3>Review the route label</h3>
          <p>Open <strong>Review route labels</strong> on the phone. Send a follow-up asking to keep the airport code, then <a href="#apps">inspect the revised diff on desktop</a>.</p></div>
        <a class="native-link" href="${linkTo(prefix, "ios")}">See the native iPhone build <span aria-hidden="true">↗</span></a>
      </div>
      <figure class="phone-figure">
        <div class="phone-frame" data-theme="dark"><div class="phone-system-bar" aria-hidden="true"></div>
          <div id="iphone-app"><a class="phone-fallback" href="${linkTo(prefix, "iosSessions")}"><img width="${ios.width}" height="${ios.height}" src="${captureSrc(prefix, "ios-sessions")}" loading="lazy" alt="Explore the session list captured from the native iPhone app"></a></div>
        </div><figcaption>Interactive iPhone demo · Sample data</figcaption>
      </figure>
    </div>
  </section>`;
}

function screenPage(prefix, app, screen) {
  const { label, file, description } = screen;
  const image = captureSrc(prefix, file);
  const isDesktop = app === desktop;
  return `<div class="frame app-reader">
    <nav class="platform-nav" aria-label="Return to the product"><a href="${linkTo(prefix, "home")}#${isDesktop ? "apps" : "iphone"}">← Back to the ${isDesktop ? "desktop app" : "iPhone walkthrough"}</a></nav>
    <article class="screen-spread ${isDesktop ? "wide-screen" : "handheld-screen"}">
      <div class="screen-copy"><p class="kicker">${app.platform}</p><h1>${app.title}</h1>
        <p>${description}</p>
        <a class="setup-link" href="${linkTo(prefix, "quickstart")}#apps-from-source">Run the apps from source <span aria-hidden="true">→</span></a>
        ${isDesktop ? `<p><a class="setup-link" href="${prefix}assets/workbench-reference.png">View the original worktree sketch</a></p>` : ""}
      </div>
      <figure><a class="enlarge-screen" href="${image}" aria-label="Open full-size ${app.title} screenshot, ${label}"><img src="${image}" width="${app.width}" height="${app.height}" alt="${description}"></a>
        <figcaption><span>${label} · Sample session data</span><a href="${image}">Full size ↗</a></figcaption>
      </figure>
    </article></div>`;
}

export const appPages = Object.fromEntries(
  [desktop, ios].flatMap((app) =>
    app.screens.map((screen) => [
      screen.key,
      {
        title: `${app.title} · ${screen.label}`,
        description: screen.description,
        render: (prefix) => screenPage(prefix, app, screen),
      },
    ]),
  ),
);
