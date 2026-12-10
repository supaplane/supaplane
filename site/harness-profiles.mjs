export const profiles = {
  claude: {
    description:
      "Anthropic’s coding agent reads a repository, edits files and runs commands from your terminal.",
    feature: "Ask Claude to trace a failing test, explain the cause and propose a patch.",
    integration:
      "GitHub Actions can start Claude from an @claude mention in an issue or pull request.",
    url: "https://code.claude.com/docs/en/github-actions",
  },
  opencode: {
    description:
      "OpenCode is an open-source coding agent with a terminal interface and a choice of model providers.",
    feature: "Get feedback about type errors while the agent edits a file.",
    integration:
      "OpenCode v1 connects to language servers for diagnostics in the languages you use.",
    url: "https://opencode.ai/v1/docs/lsp/",
  },
  cursor: {
    description:
      "Supaplane’s Cursor adapter connects to the Cursor agent CLI on your host. Cursor’s current product name is Grok Build.",
    feature: "Use a signed-in Cursor CLI to work on a task in your project checkout.",
    integration:
      "Supaplane starts cursor-agent acp and exchanges session messages over Agent Client Protocol.",
    url: "https://grok.com/news/cursor-is-now-grok-build",
  },
  codex: {
    description:
      "OpenAI’s coding agent works on a checkout, runs tests and helps review the resulting changes.",
    feature: "Ask for a review of a patch before you open a pull request.",
    integration: "The Codex IDE extension brings the agent into VS Code and compatible editors.",
    url: "https://developers.openai.com/learn/codex",
  },
  hermes: {
    description:
      "Nous Research’s Hermes Agent keeps project memory and can turn repeatable work into reusable skills.",
    feature: "Schedule a recurring briefing and reuse the context from earlier runs.",
    integration: "Its messaging gateway lets you continue a conversation from Telegram or Discord.",
    url: "https://hermesagent.com/",
  },
  pi: {
    description: "Pi is a compact terminal agent you can customise around the way you work.",
    feature: "Extend the agent with project-specific commands or tools.",
    integration:
      "Pi packages bundle extensions, skills, prompts and themes for reuse across projects.",
    url: "https://pi.dev/",
  },
  more: {
    description:
      "Connect another agent that speaks Agent Client Protocol over standard input and output.",
    feature: "Give the agent a provider ID and choose it when starting a session.",
    integration: "Configure the executable and its arguments on the host that runs Supaplane.",
    url: "https://agentclientprotocol.com/get-started/introduction",
  },
  muse: {
    description: "Meta’s terminal coding agent uses Muse models to build, debug and review code.",
    feature: "Give Muse a bug report and inspect its proposed edits before applying them.",
    integration:
      "Muse Code can run from a command-line pipeline as well as an interactive terminal.",
    url: "https://dev.meta.ai/docs/muse-code",
  },
  antigravity: {
    description: "Google Antigravity coordinates agents across an editor, terminal and browser.",
    feature: "Inspect an implementation plan, file diff or browser recording alongside the task.",
    integration: "The browser subagent can exercise a web interface and capture what happened.",
    url: "https://antigravity.google/docs/features/",
  },
};

export function spotlightCube(prefix, items) {
  const panel = ({ id, name, target }) => {
    const { description, feature, integration, url } = profiles[id];
    return `<article class="cube-profile"><header><img src="${prefix}assets/harnesses/${id}.svg" alt="" width="44" height="44"><h3>${name}</h3></header>
      <p>${description}</p><dl><div><dt>Typical use</dt><dd>${feature}</dd></div><div><dt>Integration</dt><dd>${integration}</dd></div></dl>
      <div class="profile-actions"><a href="${target}" ${target === "#apps" ? 'data-chapter-link="Orchestration"' : ""}>${target === "#apps" ? "Open Atlas demo" : "Set up in Supaplane"} →</a><a href="${url}">${id === "more" ? "Read about ACP" : `Explore ${name}`} ↗</a></div></article>`;
  };
  const rotations = ["0deg", "90deg", "180deg", "270deg"];
  // Every quarter turn brings a different arrangement of the provider tiles into reach.
  const sides = rotations
    .map(
      (angle, side) =>
        `<div class="cube-face" style="--side:${angle}" ${side ? 'inert aria-hidden="true"' : ""}>${items
          .map((unused, slot) => {
            const index = (slot + side * 2) % items.length;
            const { id, name } = items[index];
            return `<button type="button" class="tile tile-${id}" data-slot="${index}" aria-label="Show ${name}"><img width="34" height="34" src="${prefix}assets/harnesses/${id}.svg" alt=""></button>`;
          })
          .join("")}</div>`,
    )
    .join("");
  return `<div class="cube-spread"><div class="cube-console" hidden><div class="cube-perspective"><div class="logo-cube">${sides}<div class="cube-lid" aria-hidden="true">${items.map(({ id }) => `<i class="tile tile-${id}"></i>`).join("")}</div></div></div>
    <div class="cube-turn"><button type="button" data-turn="-1" aria-label="Turn cube left">←</button><span>Turn cube</span><button type="button" data-turn="1" aria-label="Turn cube right">→</button></div></div>
    <div class="cube-profiles">${items.map(panel).join("")}</div></div>`;
}
