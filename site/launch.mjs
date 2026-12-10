import { desktopDemo, phoneTour } from "./apps.mjs";
import { hero } from "./hero.mjs";
import { guideIndex, linkTo } from "./layout.mjs";
import { principles, faq, downloadClosing } from "./launch-sections.mjs";

export const homepage = {
  title: "Supaplane",
  description:
    "Supaplane is a meta-harness for agents. Run agents across your workspaces and pick up the same session on desktop or phone.",
  render: (prefix, layout = "home") => `${hero(prefix, layout)}
  ${desktopDemo(prefix)}
  ${phoneTour(prefix)}
  <section class="frame capability-chapter" id="capabilities" aria-labelledby="capabilities-title">
    <h2 id="capabilities-title">What works today<br><em>and what’s next.</em></h2>
    <dl class="capabilities">
      <dt>Orchestration</dt><dd>Start, steer and stop agent sessions across workspaces. <a href="#apps">Try the desktop demo</a>.</dd>
      <dt>Session import</dt><dd>Preview a conversation from another tool and bring a copy into Atlas. <a href="#apps" data-chapter-link="Import">Try the sample import</a>.</dd>
      <dt>Remote access</dt><dd>Connect to a reachable daemon from your phone. An encrypted relay is planned. <a href="#iphone">Try the sample handoff</a>.</dd>
      <dt>Code review</dt><dd>Inspect a file diff when a tool call includes both versions. A dedicated Git review view is planned.</dd>
      <dt>Pull requests</dt><dd>Planned. Open a pull request from a workspace and follow its status.</dd>
      <dt>Plugins</dt><dd>Planned. Install extensions that add tools to your workspace.</dd>
    </dl>
  </section>
  <section class="frame setup-chapter" aria-labelledby="setup-title">
    <div><h2 id="setup-title">Set up <em>your workspace.</em></h2>
    <p>Supaplane has adapters for Claude Code, OpenCode and Grok Build. You can connect <a id="more-harnesses" href="${linkTo(prefix, "architecture")}#providers">many more harnesses via ACP</a>. Set up your chosen agent on the computer that runs the session, then follow Quickstart to build Supaplane.</p>
    <pre class="clone-command" aria-label="Clone the Supaplane repository"><code>git clone https://github.com/supaplane/supaplane.git</code></pre></div>
    <nav aria-label="Setup and documentation">${guideIndex(prefix)}</nav>
  </section>
  ${principles(prefix)}
  ${faq(prefix)}
  ${downloadClosing(prefix)}`,
};
