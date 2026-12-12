import { linkTo, navIcon, repository } from "./layout.mjs";
import { archive, platforms, release } from "./assets/download-catalog.js";

export const productPages = {
  downloads: {
    title: "Downloads",
    description: "Get the source for Supaplane desktop, mobile and CLI.",
    render(prefix) {
      const row = ([key, target]) =>
        `<li><div><h3>${target.name}</h3><p>${target.note}</p></div><a class="source-action" data-download="${key}" href="${linkTo(prefix, "thanks")}?platform=${key}" aria-label="Download ${target.name} source">Source ZIP <span aria-hidden="true">↓</span></a></li>`;
      return `<article class="frame product-page"><header class="product-intro"><p class="product-kicker">Downloads / ${release}</p><h1>Get Supaplane.</h1><p>Choose your platform. Every option downloads the same source archive, with setup steps for the app you choose.</p>
      <a class="product-button" data-recommended href="#platforms">${navIcon("download")}<span>Choose a platform</span></a></header>
      <div class="download-groups" id="platforms">${["Desktop", "Mobile", "Terminal"]
        .map(
          (group) =>
            `<section><h2>${group}</h2><ul>${Object.entries(platforms)
              .filter(([, target]) => target.kind === group)
              .map(row)
              .join("")}</ul></section>`,
        )
        .join("")}</div></article>`;
    },
  },
  thanks: {
    title: "Thanks for downloading",
    description: "Download the Supaplane source archive and follow the setup guide.",
    render: (
      prefix,
    ) => `<article class="frame product-page receipt"><p class="product-kicker">Supaplane / source distribution</p><h1>Thanks for taking<br>Supaplane aboard.</h1><p class="receipt-summary">Your source archive contains the desktop, mobile and command-line apps.</p>
      <div class="receipt-slip"><p>Source archive <strong>${release} · ZIP</strong></p><a class="product-button" id="archive" href="${archive}">${navIcon("download")}Download source ZIP</a></div>
      <section><h2>Build it on your machine</h2><p>Extract the ZIP and open a terminal in the project directory. Install the pinned toolchain and workspace dependencies using <a href="${linkTo(prefix, "quickstart")}">Quickstart</a>.</p><div id="target-setup" hidden><p></p><pre><code></code></pre></div></section>
      <a href="${linkTo(prefix, "downloads")}">← Other platforms</a></article>`,
  },
  pricing: {
    title: "Pricing",
    description:
      "Supaplane is free to self-host. See what is included and which costs you control.",
    render: (
      prefix,
    ) => `<article class="frame product-page pricing-page"><header class="product-intro"><p class="product-kicker">Pricing</p><h1>One plan.<br><em>It’s free.</em></h1><p>Run Supaplane on your own hardware. Bring your workspaces, connect your harnesses and keep the work on your machine.</p></header>
      <section class="plan"><div><p class="product-kicker">Self-hosted</p><h2>$0 <small>/ month</small></h2><p>Supaplane software fee</p></div><ul><li>Desktop workbench, mobile app and CLI source</li><li>Multiple workspaces and agent sessions</li><li>Agent adapters and custom ACP harnesses</li><li>Source code under Apache 2.0</li></ul><a class="product-button" href="${linkTo(prefix, "downloads")}">${navIcon("download")}Get Supaplane</a></section>
      <section class="pricing-details"><h2>What do I pay for?</h2><p>Supaplane charges no subscription or per-seat fee. You cover the hardware or hosting you choose and any fees charged by your agent or model provider.</p><h2>Can I host it myself?</h2><p>Yes. The daemon runs on your machine and serves your workspaces. <a href="${linkTo(prefix, "quickstart")}">Read the setup guide</a> or <a href="${repository}/blob/main/LICENSE">read the licence</a>.</p></section></article>`,
  },
};
