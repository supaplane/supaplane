# Design

Supaplane's visual system is the **Fold** system. It is small, deliberate, and opinionated. Paper and charcoal. One plane. Many riders. No recolouring the chassis.

This document is the spec. The brand prompt in [`brand-prompt.md`](brand-prompt.md) is the short form. The reference image inventory lives in the operator's Obsidian vault under `System/Attachments/supaplane-logo/` (32 root images, plus `remix/` and `aero/` exploration sets).

## Thesis

> The plane is the chassis. Identity rides on top.

Concretely:

- The paper plane is always the same paper plane. One cream colour, one fold geometry, one silhouette.
- Harness identity (Claude, Codex, Gemini, OpenCode, Cursor), human identity (avatar), and custom identity (SOUL mascot) all sit on top of the plane as a sticker or badge.
- Status (fly, form, land, crash) is expressed by the plane's posture and small motion. Never by recolouring the plane.
- Density of stickers expresses personality: one clean foil badge is a default agent; a cluster of mixed stickers is a custom SOUL plane.

This is also the multiplayer metaphor. The primary surface is a sky of planes in loose formation. You read who's running by reading the rider, not by parsing tabs.

## Marks

Four marks are locked. They are roles, not alternatives.

| Mark                       | Role      | Where it lives                                               | File                                         |
| -------------------------- | --------- | ------------------------------------------------------------ | -------------------------------------------- |
| `#07` flat mono silhouette | Structure | Favicon, 16-32px, CLI chrome, light docs                     | `supaplane-logo/07-flat-mono-silhouette.jpg` |
| `#10` flat app icon        | Product   | macOS dock, Electron app icon, GitHub social, dark UI chrome | `supaplane-logo/10-flat-app-icon-gen.jpg`    |
| `#01` cream paper icon     | Soul      | Marketing, OG image, hero, onboarding empty states           | `supaplane-logo/01-app-icon-cream.jpg`       |
| `#05` premium isometric    | Gallery   | Premium stills, blog covers, launch announcement             | `supaplane-logo/05-premium-isometric.jpg`    |

Mark hierarchy, smallest to largest: `#07` → `#10` → `#01` → `#05`. The mono mark (`#07`) is always available; the others rotate by surface.

Rules:

- Never tint the mono mark. It is `ink` or `paper-white`. Only.
- The flat app icon (`#10`) uses only `paper-100`, `paper-200`, `paper-300` on `charcoal-800`. No gradients.
- The cream and premium marks may carry soft warm shadows. No cyan, no metallic silver.
- The wordmark "Supaplane" sits next to `#07` in mono contexts, or alone with the `#10` icon in product chrome. Medium weight, slightly tight tracking.

## Palette

The Fold palette is paper and charcoal. Amber is a functional UI accent, not a brand colour. Hex values live in [`fold-tokens.css`](fold-tokens.css); this page is the meaning.

### Neutrals

| Token          | Hex       | Use                                |
| -------------- | --------- | ---------------------------------- |
| `ink`          | `#0A0A0A` | Mono mark, text on light           |
| `charcoal-950` | `#121212` | App background (matches the shell) |
| `charcoal-900` | `#1A1A1A` | Panels, sidebar                    |
| `charcoal-800` | `#242424` | Elevated cards, app icon tile      |
| `charcoal-700` | `#333333` | Borders, dividers                  |
| `fog`          | `#A8A29E` | Muted text, inactive               |

### Paper

| Token         | Hex       | Use                                      |
| ------------- | --------- | ---------------------------------------- |
| `paper-100`   | `#F5F0E8` | Primary paper (mark face, light mode bg) |
| `paper-200`   | `#E8E0D4` | Fold shade mid                           |
| `paper-300`   | `#D4C9B8` | Fold shade deep, taupe wing              |
| `paper-white` | `#FAFAF8` | Pure highlight, `#05` stills             |

The flat mark (`#10`) uses only `paper-100`, `paper-200`, `paper-300` on `charcoal-800`. The cream mark (`#01`) uses the same hues plus grain and soft warm shadow.

### Passenger (activity mark)

The chrome loading mark is a drawn passenger, not the `#07` silhouette. Two colours only. They do not invert in light mode — the creature stays cream on navy.

| Token             | Hex       | Use                          |
| ----------------- | --------- | ---------------------------- |
| `passenger-cream` | `#EDE3C4` | Egg body, working disc       |
| `passenger-navy`  | `#163A5F` | Eyes, smile, drawn line work |

### Accents (functional only)

| Token    | Hex (dark) | Hex (light) | Use                                        |
| -------- | ---------- | ----------- | ------------------------------------------ |
| `signal` | `#E8B33D`  | `#8C6110`   | Primary buttons, focus ring, "live" status |
| `fly`    | `#3D9B6E`  | `#3D9B6E`   | Success, landed                            |
| `crash`  | `#C45C5C`  | `#C45C5C`   | Errors only                                |

On `signal`, label text is `ink` in dark mode and `paper-white` in light mode.

Rules:

- Logo and brand chrome stay paper + charcoal.
- Amber (`signal`) is for UI signal. Buttons, focus rings, "live" indicators. Not identity.
- Errors use `crash` on UI chrome only. Never paint the plane red.

### Optional wink

| Token       | Hex                         | Use                                         |
| ----------- | --------------------------- | ------------------------------------------- |
| `supa-soft` | `#3ECF8E` at 10-15% opacity | Hover glows, selection, "local-first" badge |

`supa-soft` is a wink to the Supabase lineage, not a brand colour. Use sparingly.

## Typography

Geometric sans for product UI. Mono for logs and code.

| Role        | Family         | Weight            |
| ----------- | -------------- | ----------------- |
| Product UI  | Inter          | 400 / 500 / 600   |
| Wordmark    | Inter          | 500, -1% tracking |
| Logs / code | JetBrains Mono | 400 / 500         |

Wordmark rules:

- Medium weight, slightly tight tracking.
- Sentence case: "Supaplane", not "SUPAPLANE" or "supaplane".
- Sits beside the mark with a 1x mark-height gap.
- In product chrome, use `#07` next to it. In marketing hero, use `#01` or `#05`.

## Surfaces and corners

| Workbench surface             | Tokens                                    | Treatment                                      |
| ----------------------------- | ----------------------------------------- | ---------------------------------------------- |
| Conversation                  | `bg-app`                                  | Base surface for the transcript.               |
| Navigation and inspection     | `bg-panel`, `border-hairline`             | Separate adjacent panes with a 1 px divider.   |
| Composer and elevated surface | `bg-elevated`, `radius-lg`                | Use a 12 px radius around the composer group.  |
| Inputs and code blocks        | `bg-inset`, `border-control`, `radius-md` | Keep input boundaries visible in both themes.  |
| Dialogs and drawers           | `bg-panel`, `bg-overlay`                  | Dim the workbench under the active surface.    |
| Workbench controls            | `radius-md`, `control-min-height`         | Use an 8 px radius and a 44 px minimum target. |

Choose tokens by role so desktop, web and Storybook can render the same component in light and dark. Keep app icons and rider badges on their approved palettes and shapes.

## Workbench interaction

- Use `bg-hover` for pointer feedback. Give the current workspace and session the persistent `bg-selected` fill. Keep the accent rule on the selected workspace and the underline on the active tab.
- Use `border-focus` with the 2 px `stroke-focus` for keyboard focus. Selection, hover and focus can appear together.
- Use `bg-error` and `text-error` for validation and recovery. Keep the field label and the error message together.
- Use `text-subtle` for placeholders on inset fields and the composer. Placeholder text should reach 4.5:1 contrast in each theme.
- Render 16 px interface glyphs with the surrounding control's text colour. The mark and passenger assets keep their own colours.
- Use the shared 120 ms control motion and easing for hover feedback, and honour reduced motion.

## Sticker system

The sticker system is the identity layer. It is how harness, human, and SOUL identity are expressed on the shared chassis.

### Finish

- **Matte.** Default. Soft print, no shine. Used for harness badges (Claude, Codex, Gemini, OpenCode, Cursor).
- **Foil.** Holographic rainbow sheen. Premium / pro / favourite / SOUL rare drops. Visible at any size.
- **Mixed.** Both finishes on one plane. Tasteful and sparse, not sticker bomb.

### Placement zones

| Zone    | Purpose                    | Notes                                        |
| ------- | -------------------------- | -------------------------------------------- |
| Nose    | Primary harness badge      | Most prominent. ~25-30% of plane length.     |
| Wing    | Secondary harness or trait | One or two. Always clear of the fold line.   |
| Spine   | Status strip / trail       | Long thin foil tape. Crash state shows here. |
| Cluster | Custom SOUL personality    | 3+ stickers across the upper wing. Rare.     |

### Density

- **Sparse.** One sticker (typically foil on nose). Clean default agent.
- **Medium.** Two stickers (matte + foil, or two matte). Configured agent.
- **Dense.** Three to five stickers, mixed finishes. Custom SOUL plane. No more than five.

### Status as posture

| State     | Posture                                            | Mark         |
| --------- | -------------------------------------------------- | ------------ |
| Flying    | Level, faint motion lines                          | none         |
| Formation | Slight tilt, two faint wingmen                     | none         |
| Landed    | Flat on ground, green check near badge             | `fly` chip   |
| Crashed   | Wing tip crumpled, dipped nose, badge still on top | `crash` chip |

Crash never repaints the plane. The badge stays. Posture and chip colour do the work.

### Avatar / rider tokens

The badge that sits on the plane follows a fixed composition model:

- **Chassis.** Plane silhouette, paper colour, fixed.
- **Rider.** Either an official harness mark, a human avatar, or a SOUL mascot. The rider sits at the nose zone, ~25-30% of plane length.
- **Optional wing.** Secondary trait. Only on configured or dense planes.

Legal: only render official marks where the trademark permits. Fall back to monogram tiles (e.g. `C` for Claude, `X` for Codex) when uncertain.

## Motion

Motion is small and paper-like.

- **Default duration.** 120-180 ms.
- **Easing.** `cubic-bezier(0.22, 1, 0.36, 1)` (ease-out).
- **Fold.** Panel open. Scale from `0.96` to `1.00` plus 2° rotate. 160 ms.
- **Land.** Success. Plane tilts up 4°, then settles. 220 ms.
- **Crash.** Plane tilts down 8°, wing tip crumples in (SVG path morph). 260 ms.
- **Sticker apply.** Pop in: scale `0.6` to `1.0`, slight `rotate(-3deg)` to `0`, 140 ms with a soft bounce.
- **Activity mark.** Idle is the passenger egg (`passenger-cream` body, `passenger-navy` face). Eyes blink on a 5 s ease-in-out — `scaleY` only, never the body. Working lets the face go: cream disc, `fog` ring at 70%, `signal` moon on a 1.2 s linear rotor. The egg never spins. `prefers-reduced-motion` freezes the blink and the moon. Status tone lives on the chip, not the mark.

No spinning logos. No shimmer on the brand mark. Within the activity mark, only the moon turns. Plane motion is folding, landing, or being stuck with a sticker.

**Fold / Motion / Blob Animations** in Storybook preserves the raster landing experiments. The examples combine CSS crossing lanes, a two-frame blink and transparent walk and wave clips. Use an ink backdrop with warm paper figures and ink linework so the passengers stay visible in both themes. Start decorative previews paused and give users one control to play and pause the whole scene. This also applies with reduced motion enabled. Use the family's original raster art for these examples and the Cast rig for editable poses and proportions.

Fold defines these durations for the reference loops. A crossing lane can set its own pace and phase.

| Loop  | Duration | CSS token                  |
| ----- | -------- | -------------------------- |
| Cross | 8,000 ms | `--fold-motion-blob-cross` |
| Bob   | 2,600 ms | `--fold-motion-blob-bob`   |
| Sway  | 3,200 ms | `--fold-motion-blob-sway`  |
| Blink | 3,400 ms | `--fold-motion-blob-blink` |

### Cast diagrams

Open **Fold / Motion / Cast Diagrams** in Storybook. The [Cast motion page](../packages/cast/demo/motion.html) and [animation source](../packages/cast/demo/motion.ts) are the working examples. They use sample data and the shared rig. The examples open on a still frame with one Play motion button.

Choose the scale by what the reader needs to follow.

| Example          | What moves                                                                           | What stays fixed                                                                    |
| ---------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| Worktrees        | Two passengers crouch and jump in sequence                                           | Each foot lands on its own key. The branch stays connected.                         |
| Mobile           | One message crosses from the monitor to the phone. The passenger turns to follow it. | The devices, stand and screen contents share the same projection.                   |
| Code review      | The pages separate and the magnifier follows the reviewer’s hand.                    | The file stays aligned. Plus and minus signs identify the edit even without colour. |
| Compact diagrams | A reply arrives, a diff opens, one task splits or two checks finish.                 | Each caption names one result. Keep labels legible in the final pose.               |

Use a 440 × 282 drawing for a scene and a 240 × 116 drawing for a compact explanation. On narrow screens stack the text and scene. Give the quieter drawings a dark ground, paper outlines and one signal accent. Reserve red and green for real differences and statuses. Keep the brand mark still.

**Drawing devices.** Use mirrored 30° axes for the screen faces. In SVG, put the monitor bezel, window and text in a group with `matrix(.8660254 -.5 0 1 x y)`. Use `matrix(.8660254 .5 0 1 x y)` for the phone. Draw thickness along the other axis and keep vertical edges vertical. Place the travelling message outside both groups. At each endpoint it must match the position and tilt of its copy on the screen.

**Timing.** Give a quick movement a short preparation and a readable landing. The keycap example reads the following durations from [Fold tokens](fold-tokens.css) once, then converts milliseconds to seconds for the rig.

| Beat   | Duration | Token                       | Direction                                                |
| ------ | -------- | --------------------------- | -------------------------------------------------------- |
| Crouch | 210 ms   | `--fold-motion-cast-crouch` | Lower the torso and keep both feet planted.              |
| Flight | 460 ms   | `--fold-motion-cast-flight` | Use a single arc. Tuck the feet and let the arms follow. |
| Settle | 180 ms   | `--fold-motion-cast-settle` | Bend the knees on contact, then release the weight.      |

Stagger the second passenger by 320 ms. Give the result at least a second on screen before the loop resets. The compact examples use the same rise, hold and release pattern. A pointer moves to its target before the click, then the edit opens. Keep real UI feedback on the existing control timings.

**Playback.** Drive the whole illustration from one elapsed clock. Stop it when the page is hidden, resume from the same frame, and pause if reduced motion is requested. Show the result without requiring playback. Check the first frame, deepest crouch, hand contact, landing and loop boundary at desktop and phone widths. See [the rig recipe](../packages/cast/README.md#animate-a-cast-diagram) for pose and contact coordinates.

## Light and dark

The system inverts cleanly.

- **Dark (default).** `charcoal-*` background, `paper-*` mark and text. The default product surface.
- **Light.** `paper-100` background, `ink` mark, `charcoal-900` text. `#07` mono wins here. Used for marketing, docs, light-mode preference.

In dark, accent amber is `signal` (`#E8B33D`). In light, use the deeper amber (`#8C6110`) so label contrast stays at least 4.5:1.

## The Cast (passenger family)

The passengers are a rigged, procedural family modelled on the approved family sheet. The activity mark's egg is their resting form; landing pages, onboarding and marketing use the full cast.

- **Construction.** Body and legs are one gooey silhouette (blur/threshold); arms are thick, even sausages with broad round tips that bulge out of the body as rounded shoulders; the `passenger-navy` crease starts at the armpit, runs along the inner edge and stops short of the tip.
- **Colours.** Product surfaces use `passenger-cream` and `passenger-navy`. The Cast playground opens in Fold with an ink stage, cream passengers and amber rig guides. Marketing can choose Fold or one of the alternate palettes in the playground.
- **Motion.** IK arms reach hand targets, knees bend between the projected hip and planted foot, the body squashes and leans, and every pose value runs through a damped spring so actions blend with follow-through. 19 actions (idle, walk, run, hop, wave, cheer, jump, dance, love, shy, think, sad, surprised, scared, grumpy, sleepy, laugh, dizzy, throw plane), 6 props (suitcase, plane, balloon, coffee, backpack, passport), 4 hats (cap, pilot, shades, beanie).
- **Hats.** A navy crown on navy disappears — crowns get a cream rim (`hatfill`) so they read as hats.
- **Where it lives.** `@echohello/cast` (`packages/cast`) is the rig. Open **Fold / Cast / Playground** in Storybook to edit proportions, preview actions and export rig JSON or SVGs. Run `bun run --cwd packages/cast dev` to develop the playground independently. The Supaplane Figma file carries tokens, passenger variants and compositions for the family, parade and pose sheet.

## Components

The components are minimal and rely on token, sticker, and mark primitives.

### Activity mark

- Idle: tall `passenger-cream` egg, `passenger-navy` dots and U-smile. No arms at 16 px.
- Working: cream disc, `fog` ring, `signal` moon. See Motion.
- Never recolour the egg for status. The chip carries tone.

### Status chip

- Use `bg-elevated` with a `text-secondary` label and a decorative dot.
- The dot uses `state-live`, `state-landed` or `state-error`. Paused states use `text-muted`. Use the same dot colours in navigation and inspection.
- Keep the label visible so the state remains clear without colour.

### Button

- **Primary.** Pair `accent` and `text-on-accent` for actions such as starting a session or sending a message.
- **Secondary.** Pair `bg-elevated` and `border-control` for actions such as cancelling a dialog.
- **Danger.** Use `text-error` on the label and border. Hover uses `bg-error`.
- Preserve the action label while busy. Give disabled controls `bg-disabled` and `text-disabled`.

### Sidebar item

- Group workspaces under their repository. Show a short workspace name, its branch or directory type, and its session count.
- The current workspace has a left accent rule and selection fill. Session rows show the session title and a labelled state.
- On narrow windows, open navigation or inspection as a drawer over the conversation. Return focus to the drawer control on keyboard dismissal.

### Empty state

- Product chrome (sidebar, transcript) uses the idle activity mark at 28–32 px, not `#01`.
- Marketing empty states may still use a single `#01` plane (or `#10` flat if size is constrained) on `charcoal-900`.
- Title in `paper-100`, body in `fog`, primary CTA in `signal`.
- No illustration spam. One mark, one message.

## Avatar / rider identity

Agents and humans use the same visual language.

- Same plane chassis, always.
- A coloured tile badge sits on the nose zone (matte by default, foil if "favourite" or "rare").
- Sidebar lists show the plane + rider at 18 px.
- Fleet view (formation) shows them at 32 px or larger.

Avoid:

- Different shapes for human vs agent.
- Recoloured planes (the chassis is always paper).
- Cartoon avatars. The plane is the avatar; the rider is the sticker.

## Forbidden patterns

- Cyan sky gradient as a brand colour.
- Metallic silver, chrome, sci-fi glow.
- Rainbow logo (gradients across the whole mark).
- Recolouring the paper plane to mean "this is Codex" or "this is Claude".
- Painting the plane red for crashes.
- Drop shadow under the brand mark in product chrome (shadows are for premium stills and hero only).
- Tailwind palette defaults. Use the tokens above, exported as CSS custom properties and Tailwind theme keys.

## Reference inventory

Locked images, all under `System/Attachments/supaplane-logo/` in the operator's Obsidian vault:

- **Core marks 01-10.** Photoreal cream, monoline sage, fleet illustration, soul mascot, premium isometric, flat 2D, flat mono, Cursor-style 2.5D, flat facets black, flat cream app icon.
- **Design system ex-01-05.** Colour palette board, logo usage, dark/light UI, agent liveries (superseded by sticker system), mark hierarchy.
- **Identity / badges ex-06-13.** Badge grid, fleet marketing, formation UI, identity socket, wrong vs right, SOUL wizard, status posture, fleet sky.
- **Stickers ex-14-22.** Formation with stickers, sparse vs dense, sticker sheet, matte/foil/mixed, macro stickers, foil close-up, placement zones, icon row, customizer UI.
- **`remix/`** (16 images). Paper / jet hybrid explorations.
- **`aero/`** (71 images). Aero / FIDS / colour grid explorations.

For the locked brand, prefer the root set. Treat `remix/` and `aero/` as source material for future variants, not as canon.

## Implementation

The [Figma file](https://www.figma.com/design/1NrT8IG0Td40yzapRGVwPY/Supaplane) is the visual source. Implement from Foundations, Components, and the current desktop/mobile screens. Do not implement from Archive.

| Surface                                | Source                                                                 |
| -------------------------------------- | ---------------------------------------------------------------------- |
| CSS custom properties + Tailwind theme | [`fold-tokens.css`](fold-tokens.css) via `packages/web/src/styles.css` |
| React Native                           | `packages/app/src/theme.ts`                                            |
| Web chrome                             | `packages/web/src/components/`                                         |
| Native primitives                      | `packages/app/src/components/Button.tsx`, `TextField.tsx`              |

At 1280 px and above the workbench has a 288 px workspace rail, a flexible transcript and a 360–430 px inspection pane. Below 1280 px, use drawers and keep the conversation visible. Below 768 px, use 16–24 px gutters and keep controls at least 44 px tall. Transcripts scroll independently.

Run Fold Storybook with `bun run --cwd packages/web storybook`. The Foundations page renders the shared tokens, and the component stories demonstrate workbench controls and states with local fixtures.

## Cross-references

- [`brand-prompt.md`](brand-prompt.md) — short brand description, paste-ready.
- [`architecture.md`](architecture.md) — package and run-time topology; surfaces the design system serves.
- [`providers.md`](providers.md) — where rider identity (harness badges) come from.
- Build-research notes in the operator's Obsidian vault (`Notes/2026-07-08 - Supaplane Naming, Identity, and Setup Decisions.md`) — the full reasoning behind the Fold system.
