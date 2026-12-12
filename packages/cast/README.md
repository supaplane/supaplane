# @echohello/cast

Procedural, rigged vector passengers: the Supaplane mascots as live SVG. Zero runtime
dependencies; used by the web renderer and marketing surfaces.

```bash
bun run --cwd packages/cast dev    # demo playground on http://127.0.0.1:5182
bun run --cwd packages/cast test   # rig unit tests
```

## How a passenger is drawn

- **Silhouette.** `outline()` builds the body in body-rest units (origin at the bottom centre,
  `-y` up). The default is the _classic_ passenger from the family sheet: a slightly squashed round
  dome, a straight neck and a smooth flare to the belly (`head`, `dome`, `neck`, `bellyAt`). Set
  `head: 0` for the older egg bodies (`topN`, `botN`, `egg`, `dome`).
- **Goo.** Body and legs share one blur/threshold filter so legs fuse into the silhouette. Arms go
  through a second, softer pass with a copy of the body, which rounds the shoulders.
- **Knees.** Each leg is a rounded hip, knee and foot chain. Compression bends the knee outward in front view and forward in profile. The same chain drives the silhouette, separation halo and joint overlay. The original proportions stay in the presets. Try leg lengths of 44 to 53 in the Rig lab for the longer diagram poses.
- **Arms.** Two-bone IK chains drawn as thick sausages (`armW`, `armTaper`, `armK` for length).
  The navy crease is an even stroke along the body-facing edge: round-ended at the armpit, curling
  under the tip so it opens into the background. The inner side is chosen once per arm, so folded
  or raised arms never flip it.
- **Springs.** Every pose value (hands, feet, stretch, lean, face) is a damped spring, so actions
  blend with follow-through.
- **Turnaround.** `yaw` (degrees) and `depth` project the rig for three-quarter, profile and back
  views; far-side limbs and props re-stack behind the body. From a front view, the walk and run
  cycles turn 28° into the direction of travel and settle back to the authored view at rest.
- **Overlap.** Each passenger draws a halo behind itself. `Stage.setOverlap()` picks `outline`
  (background-coloured line, the brand default, matching the source art), `shadow` or `none`.

## API sketch

```ts
import { PRESETS, Stage, startClock } from "@echohello/cast";

const stage = new Stage(svgElement, { palette: "navy", overlap: "outline" });
const pip = stage.add({ ...PRESETS.classic }, { x: 200, ground: 300 });
pip.play("wave");
startClock();
```

Actions: idle, walk, run, hop, wave, cheer, jump, dance, love, shy, think, sad, surprised, scared,
grumpy, sleepy, laugh, dizzy, throw (needs the plane prop). Props: case, plane, balloon, coffee,
backpack, passport. Hats: cap, pilot, shades, beanie. Palettes: fold, navy, cream, bronze, charcoal,
sky, dusk. The playground opens with Fold.

The demo exposes `?clean=family|turnaround|parade|lab&ratio=16:9&palette=navy&overlap=outline` for
bare embeds, and `&fixed=1` adds `window.__castStep(dt)` for deterministic frame capture.

## Animate a Cast diagram

Run `bun run --cwd packages/cast dev` and choose **Motion**, or open **Fold / Motion / Cast Diagrams** in Storybook. Both use [motion.html](demo/motion.html), [motion.css](demo/motion.css) and [motion.ts](demo/motion.ts). The three large drawings and four compact loops run together. The [Fold guide](../../docs/design.md#cast-diagrams) covers colours, projection and timing.

1. Draw the stationary parts in SVG. Give each moving group an ID. Put the passenger on its own transparent stage so foreground props can cover its hands.
2. In `motion.ts`, use a local time in seconds. `gate(t, start, peak, release, end)` eases from zero to one, holds, then eases back to zero. Give related elements the same gate. For a jump, call `jumpBeat(t)` from the Cast package. It returns a crouch, normalised flight height, landing compression and contact time. Use `passenger.play("jump")` when the character needs no custom choreography.
3. Move the platform and passenger origin together. Use `bob` for compression and `stretch` for shape. Use `pose.footrests` for planted feet and `pose.grips` for hand targets. Both take projected passenger-local coordinates. Convert a stage point using `stage.l` and a local point using `stage.w`.
4. Step the passenger once, edit its pose, then render. Position a held prop from the solved hand after rendering. This keeps the handle attached even when the requested target is beyond the arm’s reach.

```ts
// Inside a custom frame callback. Do not also call startClock for this stage.
passenger.G = platformY;
passenger.step(dt, elapsed);
const pose = passenger.pose();
const ankleY = -passenger.p.legW / 2;
const stance = passenger.p.legGap / 2;
pose.footrests = [
  [-stance, ankleY],
  [stance, ankleY],
];
pose.grips = [stage.l(passenger, [handleX, handleY]), undefined];
passenger.render(pose, false);
const hand = passenger.handsW[0];
if (hand) {
  const [x, y] = stage.w(passenger, hand);
  handle.setAttribute("transform", `translate(${x} ${y})`);
}
```

For a new example, add its draw function to the shared frame callback. Pick a still time that shows the result. Test pause and resume mid-action, then check that the feet stay on the surface in the Rig lab with the joint overlay on. Run `bun run --cwd packages/cast test` and `bun run --cwd packages/cast build:demo` before sharing.
