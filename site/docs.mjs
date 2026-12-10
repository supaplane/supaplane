import { builtInHarnesses } from "./assets/harnesses.js";
import { docsLayout, guideIndex, linkTo, repository } from "./layout.mjs";

const sourceDoc = (file, label) => `<a href="${repository}/blob/main/docs/${file}.md">${label}</a>`;

export const docsPages = {
  docs: {
    title: "Documentation",
    description:
      "Set up Supaplane, a meta-harness for agents, and manage sessions across workspaces.",
    render: (prefix) =>
      docsLayout(prefix, "docs", {
        heading: "Supaplane docs",
        intro:
          "Set up Supaplane from source, follow agent sessions across workspaces, and troubleshoot your development environment.",
        sections: [
          ["guides", "Guides", guideIndex(prefix)],
          [
            "scope",
            "What these docs cover",
            `<p>These guides cover development from a source checkout. The launch site and guides are static pages. The workbench runs separately on your machine.</p>
          <p>For more detail, see the ${sourceDoc("development", "repository development guide")} and the <a href="${repository}">source code</a>.</p>`,
          ],
        ],
      }),
  },
  quickstart: {
    title: "Quickstart",
    description: "Build Supaplane from source, start the daemon and open the web workbench.",
    render: (prefix) =>
      docsLayout(prefix, "quickstart", {
        heading: "Quickstart",
        intro:
          "Build Supaplane from a source checkout and open the workbench on the same machine. This is a development setup.",
        sections: [
          [
            "requirements",
            "Tools you need",
            `<p>Install Git and <a href="https://mise.jdx.dev/">mise</a>. The repository pins Node 22.23.0 and Bun 1.4.5 in <a href="${repository}/blob/main/mise.toml"><code>mise.toml</code></a>. To start an agent session, have a compatible runtime installed and signed in on the daemon host.</p>`,
          ],
          [
            "build",
            "Get the source and build",
            `<pre><code>git clone https://github.com/supaplane/supaplane.git
cd supaplane
mise install
bun install
bun run build</code></pre>
          <p>If mise asks you to trust the config, review <code>mise.toml</code> and run <code>mise trust</code> from the checkout. The build emits Cast, protocol, client, server and CLI packages.</p>`,
          ],
          [
            "run",
            "Start the daemon and web renderer",
            `<p>Keep this command running in the first terminal:</p>
          <pre><code>mise run dev-daemon</code></pre>
          <p>From the same checkout in another terminal:</p>
          <pre><code>mise run dev-web</code></pre>
          <p>Open <a href="http://127.0.0.1:5179/">http://127.0.0.1:5179/</a>. The web renderer forwards API and WebSocket requests to the daemon at <code>127.0.0.1:17687</code> by default.</p>`,
          ],
          [
            "apps-from-source",
            "Run the desktop and mobile apps",
            `<p>With the daemon and Vite renderer running as above, open a third terminal at the repository root and start the Electron shell:</p>
            <pre><code>mise run dev-desktop</code></pre>
            <p>For iOS development, use a Mac with Xcode and an installed iOS simulator. The repository’s mobile build checks the app, and its iOS script invokes Expo’s local native build:</p>
            <pre><code>bun run build:app
bun run --cwd packages/app ios</code></pre>
            <p>The mobile app needs a daemon endpoint reachable from the device. On a physical phone, loopback points to the phone itself. See the <a href="${linkTo(prefix, "desktop")}">desktop</a> and <a href="${linkTo(prefix, "ios")}">iPhone development captures</a>.</p>`,
          ],
          [
            "next",
            "Open a project",
            `<p>Choose a local Git checkout in the workbench, then create a session with an available provider. Use separate worktrees to keep parallel changes in separate directories. Stop the development processes with <kbd>Ctrl</kbd>+<kbd>C</kbd> when you're done.</p>
          <p><a href="${linkTo(prefix, "troubleshooting")}">Troubleshoot the local setup</a> or read the ${sourceDoc("development", "full development guide")}.</p>`,
          ],
        ],
      }),
  },
  harnesses: {
    title: "Connect a harness",
    description: "Start a Supaplane session with an existing agent on its host.",
    render: (prefix) =>
      docsLayout(prefix, "harnesses", {
        heading: "Connect a harness",
        intro:
          "Build and start Supaplane, then choose a harness installed on the same host as the daemon. Your agent keeps its own credentials.",
        sections: [
          [
            "first",
            "Before you start",
            `<p>Follow <a href="${linkTo(prefix, "quickstart")}#build">Quickstart</a> to build the workbench, start the daemon and open a project. Use the same operating-system account for the daemon and the agent you configure below.</p>`,
          ],
          ...builtInHarnesses.map(({ id, name, command }) => {
            const [executable] = command.split(" ");
            const setup = {
              claude:
                'Install the CLI on the host and complete its sign-in or provider configuration. Confirm it can answer a prompt in your checkout. <a href="https://code.claude.com/docs/en/quickstart">Claude Code quickstart</a>.',
              opencode:
                'This checkout uses the OpenCode v1 SDK. Configure a model provider in the CLI and confirm it can answer a prompt in your checkout. <a href="https://opencode.ai/v1/docs/">OpenCode v1 setup</a>.',
              cursor:
                'This adapter expects an installed Cursor CLI with <code>cursor-agent acp</code>. Sign in on the daemon host and check <code>cursor-agent acp --help</code>. For an ACP runtime with a different executable, follow <a href="#acp">Another ACP harness</a>.',
            }[id];
            return [
              id,
              name,
              `<p>${setup}</p><p>In the shell that will start the daemon, verify that the executable is on your path:</p>
            <pre><code>${executable} --version</code></pre>
            <p>In the workbench, open the project and choose <strong>Start a new session</strong>. Select <code>${id}</code> in <strong>Agent provider</strong>, then start the session. Send a first prompt, such as “Summarise this project’s README”, and look for the reply in the session transcript.</p>`,
            ];
          }),
          [
            "acp",
            "Another ACP harness",
            `<p>For a harness that speaks Agent Client Protocol over standard input and output, add an entry in <code>~/.supaplane/config.json</code>. Set <code>extends</code> to <code>acp</code> and <code>command</code> to the executable and its arguments. Restart the daemon and select your configured provider ID when you start a session. The <a href="${linkTo(prefix, "architecture")}#providers">runtime guide</a> explains the adapter and links to a configuration example.</p>`,
          ],
        ],
      }),
  },
  architecture: {
    title: "Architecture",
    description: "How the Supaplane daemon, clients, runtimes and Git worktrees fit together.",
    render: (prefix) =>
      docsLayout(prefix, "architecture", {
        heading: "Architecture",
        intro:
          "The daemon owns agent lifecycle and worktrees. The workbench shows and steers that work through a client connection.",
        sections: [
          [
            "daemon",
            "Daemon and clients",
            `<ol class="connection-flow" aria-label="Connection path">
          <li>Desktop, web or mobile client</li><li>Local daemon</li><li>Agent runtime</li>
        </ol>
          <p>The web renderer connects to the daemon over WebSocket. The desktop shell embeds the web renderer and supervises the daemon in a packaged build. The Expo / React Native mobile client connects to a reachable daemon address. All three renderers use the same protocol and client packages.</p>
          <p>This site documents the loopback development path. The repository's ${sourceDoc("onboarding-relay", "onboarding and relay notes")} describe remote access design and planned work.</p>`,
          ],
          [
            "worktrees",
            "Projects, sessions and worktrees",
            `<dl class="term-list">
          <div><dt>Project</dt><dd>A local Git repository registered with the workbench.</dd></div>
          <div><dt>Session</dt><dd>A conversation and its tool activity, tied to an agent runtime and a working directory.</dd></div>
          <div><dt>Worktree</dt><dd>A separate Git working directory for a task. It shares the repository's history and lets changes for different tasks stay in separate checkouts.</dd></div>
        </dl>`,
          ],
          [
            "providers",
            "Runtime boundary",
            `<p>The daemon registers built-in adapters for Claude Code, OpenCode and Cursor. To use one, install and configure its runtime on the daemon host. The adapter translates runtime events into the workbench’s session and tool-call format. Each runtime reads its own credentials and can contact its provider for model requests. Keeping the daemon local keeps process supervision and your working directories on the host.</p>
          <p>To add another harness that speaks Agent Client Protocol (ACP) over standard input and output, add an entry under <code>agents.providers</code> in <code>~/.supaplane/config.json</code>. Set <code>"extends": "acp"</code> and supply its launch command as an array of the executable and any arguments. Restart the daemon to load the entry.</p>
          <p>See ${sourceDoc("architecture", "package boundaries and build order")} and ${sourceDoc("providers", "provider configuration examples")} in the repository.</p>`,
          ],
        ],
      }),
  },
  troubleshooting: {
    title: "Troubleshooting",
    description: "Diagnose local daemon availability, workbench connectivity and provider setup.",
    render: (prefix) =>
      docsLayout(prefix, "troubleshooting", {
        heading: "Troubleshooting",
        intro: "Use these checks for the local development setup.",
        sections: [
          [
            "daemon",
            "Check the daemon",
            `<p>Keep <code>mise run dev-daemon</code> running and check its health endpoint:</p>
          <pre><code>curl -f http://127.0.0.1:17687/api/health</code></pre>
          <p>A successful response includes a status and a server ID. If the connection fails, read the daemon terminal output and confirm the listen port. If an earlier build step failed, complete <code>bun run build</code> first.</p>`,
          ],
          [
            "ports",
            "Check the renderer and proxy",
            `<p>Open the URL Vite prints after <code>mise run dev-web</code>. If you change the daemon port with <code>SUPAPLANE_LISTEN_PORT</code>, set <code>SUPAPLANE_DAEMON_PORT</code> to the same value when starting the web renderer. Use <code>SUPAPLANE_WEB_PORT</code> or <code>VITE_PORT</code> to set the renderer port.</p>`,
          ],
          [
            "provider",
            "Check the agent runtime",
            `<p>Run the agent CLI on the daemon host to confirm it is installed, available on your shell path and signed in. Restart the daemon after changing its environment. Confirm provider support and any limitations against the source revision you're running.</p>
          <p>See ${sourceDoc("providers", "provider notes")} or return to <a href="${linkTo(prefix, "quickstart")}">Quickstart</a>.</p>`,
          ],
        ],
      }),
  },
};
