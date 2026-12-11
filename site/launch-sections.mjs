import { linkTo, repository } from "./layout.mjs";

export function principles(prefix) {
  const items = [
    [
      "Open source",
      `The workbench, daemon and clients live in <a href="${repository}">one public repository</a> under Apache 2.0.`,
    ],
    [
      "Chef’s choice",
      "We’re building the workbench we want to use. We make the product decisions ourselves and aren’t looking for investment.",
    ],
    [
      "Keep your options open",
      "Pick the harness that suits the task. Each harness handles its own sign-in and model choices.",
    ],
    [
      "Work from anywhere",
      "Run the daemon where your projects live. Pick up the session from another desk or a phone that can reach that host.",
    ],
    [
      "Make it yours",
      "Something you’d change? Fork the source, reshape the workbench and run your own build.",
    ],
    [
      "Jump right in",
      `Start with a harness you already use. <a href="${linkTo(prefix, "harnesses")}">Connect it to your first session</a>.`,
    ],
  ];
  return `<section class="principles" aria-labelledby="build-values"><div class="frame principles-spread"><h2 id="build-values">How we <em>build.</em></h2>
    <dl>${items.map(([name, body]) => `<div><dt>${name}</dt><dd>${body}</dd></div>`).join("")}</dl></div></section>`;
}

export function faq(prefix) {
  const questions = [
    [
      "What do I get when I download?",
      `The current <a href="${linkTo(prefix, "downloads")}">download</a> is a source ZIP. It contains the desktop, mobile and command-line apps. <a href="${linkTo(prefix, "quickstart")}#build">Quickstart</a> walks through the build.`,
    ],
    [
      "Can I use the agent I already have?",
      `Yes. Start with Claude Code, OpenCode or Grok Build on the machine that runs the daemon. You can also configure a compatible ACP harness. <a href="${linkTo(prefix, "harnesses")}">Choose a setup guide</a>.`,
    ],
    [
      "Does my computer need to stay on?",
      `Yes, if it’s your session host. The host runs the agent and owns the worktree. Your phone needs a network route to it. <a href="${linkTo(prefix, "architecture")}#daemon">See how the clients connect</a>.`,
    ],
    [
      "What does it cost to run?",
      `The self-hosted software is free. You cover the machine and any fees your agent or model provider charges. <a href="${linkTo(prefix, "pricing")}">See pricing</a>.`,
    ],
    [
      "How do I keep parallel changes separate?",
      `Give each task its own Git worktree. Each agent can edit a separate checkout while you follow the sessions from one workspace. <a href="${linkTo(prefix, "architecture")}#worktrees">Learn about worktrees</a>.`,
    ],
  ];
  return `<section class="frame launch-faq" aria-labelledby="faq"><h2 id="faq">Frequently asked<br><em>questions.</em></h2><div>${questions.map(([question, answer]) => `<details><summary>${question}</summary><p>${answer}</p></details>`).join("")}</div></section>`;
}

export function downloadClosing(prefix) {
  return `<section class="download-closing" aria-labelledby="closing-title"><div class="frame closing-spread">
    <div><h2 id="closing-title">Bring your<br><em>harness aboard.</em></h2><p>Get the source and open your first session.</p>
    <a class="start-link" data-download-home href="${linkTo(prefix, "downloads")}">Download Supaplane ↓</a></div>
    <div class="cast-spot"><div class="pocket-cast" aria-hidden="true"><img src="${prefix}assets/classic-wave.png" alt="" width="156" height="200"></div><button hidden class="badge-control" type="button">Pause animation</button></div>
  </div></section>`;
}
