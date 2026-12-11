# Supaplane launch site

## Build and preview

From the repository root, use the tool versions pinned in `mise.toml` (Node 22.23.0 and Bun 1.4.5).

```sh
mise install
bun install --frozen-lockfile --filter @echohello/web --ignore-scripts
node site/build.mjs
```

The build writes static files to `site/dist/`. It uses the web workspace’s pinned Vite and React dependencies to bundle the same renderer shipped inside Electron. Open `site/dist/index.html` in the Orchestrator Browser panel or serve the directory on any static host.

The product page at `index.html` follows a single scroll from the interactive desktop app to an inline phone gallery, then project principles, FAQ and download. Workbench opens with one continuous carousel of harness logos and names. The link underneath counts supported adapters and opens the ACP setup guide. Pausing the strip, using keyboard focus or requesting reduced motion reveals the complete list. The separate Workbench study pages retain the layout picker for Carousel, Spotlight, Orbit, Dock and Logo Sheet. Each shows the three adapters and five other harnesses selectable in the Atlas fixture, plus a link for other ACP providers. Adapter links open setup guides, and sample links open the Orchestration chapter. The former review URLs for Fold Editorial and Field Manual redirect to the homepage. The guides under `docs/` and full-size app captures under `apps/` remain directly addressable. Page links and assets are relative for root or project-path hosting.

- `launch.mjs` composes the homepage. `apps.mjs` renders the desktop and iPhone sections and the native captures.
- `docs.mjs` contains the documentation landing and guides. `layout.mjs` owns the route map and the shared header and footer.
- `assets/home.css` styles the product page using Fold tokens. `assets/home.js` reveals the renderer when it is ready and animates the Cast greeter at the edge of the demo. It respects reduced motion.
- The build copies the canonical Fold tokens and unmodified public mark. The supplied Atlas worktree sketch is linked from the desktop capture page.

The launch site, docs and interactive Atlas demo use the system interface font on a plain visit. Choose **Mona Sans** in the footer or open `index.html?font=mona`. The selection follows internal page links and updates the desktop and inline phone in place. Titles, subtitles and body copy follow the selected interface font. Both modes use Cascadia Code for code, file paths and the terminal wordmark. The diff viewer disables ligatures, including contextual alternates, so operators such as `===` show their individual characters.

The Latin variable WOFF2 files come from [Mona Sans 5.3.1](https://www.npmjs.com/package/@fontsource-variable/mona-sans/v/5.3.1) and [Cascadia Code 5.3.1](https://www.npmjs.com/package/@fontsource-variable/cascadia-code/v/5.3.1). Their SIL Open Font Licences are alongside them in `assets/fonts/`. All font requests resolve to static assets in the site. Native app captures show the typography of the builds they depict.

## Interactive desktop and iPhone demo

`site/demo/build.mjs` uses the real renderer entry point and overrides its daemon hook for this build only. `site/demo/use-sample-workbench.ts` supplies three Atlas sessions, a Studio notes interview session and deterministic replies to the real workbench reducer. Tabs, drafts, tool output, the inspector, themes and the composer use the app’s production components. Workspace and session changes stay in memory and reset on reload. The demo makes no daemon or model requests. Its standalone entry is `workbench/index.html`. The native capture serves as a fallback while the renderer loads or when JavaScript is unavailable.

Atlas opens on **Review route labels**. Expand **Edit src/route-label.js** to see a change from airport code to destination name in the desktop tool-call diff viewer. Open the same session on the iPhone, choose **Keep the airport code** and send the editable suggestion. Expand **Revise src/route-label.js** on desktop to compare the proposal with the revised label, `Oslo (OSL)`. Both edits contain complete before and after text from `site/demo/route-label-review.ts`. All three versions live in the sample transcript.

The centre phone cycles through iPhone, Android, Duo and Samsung-style device layouts, opening a sample session and its tool output. Apple visitors start on iPhone, Android and Samsung browsers start on their matching layout, and Windows visitors start on Duo. The faded side screens and fallback use the native iOS captures. Device buttons and direct interaction hand control to the visitor. The website-only `site/demo/phone.tsx` mounts in the homepage from the same bundle as the embedded desktop renderer. The two views subscribe to the same in-memory workspaces. They share transcripts and file reads while keeping selection and drafts independent. Try “Which route goes to Oslo?” in Atlas or “What did they have in common?” in Studio notes on either surface. Reloading the page resets the sample.

## Native app captures

The galleries use local, lossless WebP copies of application screenshots. The two desktop views were captured from the unchanged macOS Electron window at source commit `ee9c9193e45f217e8dddaff6a7841bd269c5560f`, at 1344 × 838 points on a 2× display. A temporary loopback Supaplane daemon served the renderer and a deterministic offline provider supplied the Atlas route-list example. The light capture uses the app’s own theme control.

The three iPhone views come from the mobile team’s native iOS build 4 simulator review, using the original `mobile-build-4-connect.png`, `mobile-build-4-sessions.png` and `mobile-build-4-conversation.png`. They depict sample data in a separate development build. The homepage links to the native build for comparison. Each gallery page links to its full-resolution capture and remains readable without JavaScript.

## GitHub Pages

The manual Pages build reads the repository’s star count once. Counts over 100 appear beside GitHub in the navigation. Local builds can pass `--stars=<count>` to `node site/build.mjs` to preview the badge.

[The Pages workflow](../.github/workflows/pages.yml) only runs by manual dispatch. For an authorised deployment, the repository owner needs to make the workflow available on the default branch and select **GitHub Actions** as the Pages source under **Settings → Pages**. Run **Deploy launch site to GitHub Pages** from **Actions**, using the reviewed branch and the `github-pages` environment. The build packages only `site/dist/`. The project site can serve the same artifact at `/supaplane/`, including direct visits to `/supaplane/docs/` and its guide URLs. [GitHub Pages workflow guide](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)

## Design references

| Reference                                                                                                    | Homepage and docs observation                                                                                                                                          | Application                                                                                             |
| ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| [OpenChamber](https://openchamber.dev/) · [Docs](https://docs.openchamber.dev/)                              | The hero leads into a worked session, and the docs split first run from workflow and troubleshooting.                                                                  | Show the captured route lookup and its reply. The docs keep the first-run path short.                   |
| [Paseo](https://paseo.sh/) · [Docs](https://paseo.sh/docs)                                                   | The homepage lets readers choose a task, gives mobile its own story, and traces Hub triggers to connected daemons.                                                     | Lead with the wide desktop app, then let readers continue the same task on a phone in the next section. |
| [Pi](https://pi.dev/) · [Docs](https://docs.pi.dev/)                                                         | The steering and modes sections explain one action at a time. The docs separate setup, operating guides and reference.                                                 | Give each demo stop one question and an observable result from the screen.                              |
| [Capy](https://capy.ai/) · [Quickstart](https://docs.capy.ai/quickstart)                                     | A recurring mascot accompanies concrete examples of repository work. The Quickstart follows one thread through its task.                                               | Keep the Fold greeter on the workbench. Use plain technical copy for the session.                       |
| [T3 Code](https://t3.codes/) · [Docs](https://t3.codes/docs) · [Source](https://github.com/pingdotgg/t3code) | The page moves from category positioning to concrete provider setup and a build-from-source terminal. The guide separates first run from everyday work and operations. | Offer a concrete source-checkout command and the full Quickstart.                                       |
| [Remix](https://remix.run/) · [Guides](https://docs.remix.run/start-here/)                                   | The technical homepage leads into a step-by-step app build, then links to focused topic guides.                                                                        | Keep one ordered local setup and put architecture on its own page.                                      |
| [Stripe Press](https://stripe.press/)                                                                        | The featured catalogue lets the objects carry the design and supports them with small captions.                                                                        | Use short captions under the native app screens.                                                        |
| [Oxide](https://oxide.computer/)                                                                             | The homepage labels the rack as a figure and then explains the parts of the system in separate sections.                                                               | Identify the sample workspace and explain the client and daemon in the architecture guide.              |
| [Zed](https://zed.dev/) · [Docs](https://zed.dev/docs/)                                                      | The homepage depicts a specific task from its own codebase. Getting Started uses practical steps and links to deeper topics.                                           | Give the illustrative session a concrete prompt and file. Keep the docs index focused on reader tasks.  |

The [Uizze Anti UI Slop skill](https://github.com/uizze/uizze/blob/main/skills/anti-ui-slop/SKILL.md), [ThinkUI](https://github.com/Dionisselami/thinkui/blob/main/skills/thinkui-anti-slop/SKILL.md) and [Taste Skill](https://github.com/Leonxlnx/taste-skill) informed the use of original product screens and task-led copy. [Emil Design Engineering](https://github.com/emilkowalski/skills) and the [Vercel Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines) informed the greeter motion, reduced-motion handling, keyboard navigation and touch targets.

The four globe-free studies share the same offline desktop and phone demos. Workbench uses [T3 Code](https://t3.codes/)’s short path to setup. Handoff follows [Paseo](https://paseo.sh/)’s desktop-to-phone sequence with the native Supaplane captures. Session Index takes task selection from [Orchestrator](https://orchestrator.inc/) and the emphasis on identifiable workspaces from [Herdr](https://herdr.dev/). Field Note uses [Capy](https://capy.ai/)’s worked-example approach with a Fold passenger and the actual Atlas revision.

Harness badges are bundled from [Lobe Icons at revision 69b7e5e](https://github.com/lobehub/lobe-icons/tree/69b7e5ed1942e79d4dc70c895852b4d0a28f5650/packages/static-svg/icons) under the [included MIT licence](assets/harnesses/LICENSE.txt). Grok Build uses the Cursor mark, and Muse Code uses the Muse mark.

## Downloads, pricing and desktop experiences

The Downloads page suggests a platform using browser OS signals. The desktop, iOS, Android and CLI choices all identify the official release source ZIP. The thank-you page starts the archive request after a platform selection and includes a direct download link for retry or script-free visits. Update the release tag in `assets/download-catalog.js` when reviewing a new distribution. Pricing describes the free self-hosted software and distinguishes third-party model and hosting costs.

Eight chapters sit above a single Atlas window in the embedded and standalone demos. The guided cursor operates the same controls visitors can use. It starts when the demo comes into view on desktop or phone. It picks a random opening chapter, avoids the previous opening in the same browser tab when session storage is available, then loops through the eight chapters while visible. Later passes point out the existing results. Direct input hands control to the visitor. With reduced motion, visitors can explore both demos manually. The remote host picker uses fixtures. The route-audit plugin is a concept preview. Parallel assignments create separate sample chats, harness handoff keeps the same session, and delegated tasks report back to their parent. Line and browser-preview edits produce inspectable tool-call diffs. The GitHub sidebar records simulated checks and review comments in the shared transcript. All examples reset on reload.

The desktop Import chapter previews bundled conversations from Claude Code, OpenCode and an illustrative multi-agent workbench. Importing adds a copy to the shared Atlas demo state for this page visit.
