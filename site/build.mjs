// oxlint-disable-next-line import/no-nodejs-modules -- The static build runs in Node, outside the browser.
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
// oxlint-disable-next-line import/no-nodejs-modules -- The Pages build emits the existing TypeScript Cast rig as browser modules.
import { stripTypeScriptTypes } from "node:module";
import { buildWorkbench } from "./demo/build.mjs";
import { productPages } from "./product-pages.mjs";
import { appPages } from "./apps.mjs";
import { docsPages } from "./docs.mjs";
import { homepage } from "./launch.mjs";
import { heroLayouts, routes, siteLayout } from "./layout.mjs";

const output = new URL("dist/", import.meta.url);

const sharedAssets = {
  "../docs/mascots/transparent/oval-plane.png": "note-passenger.png",
  "../docs/fold-tokens.css": "fold-tokens.css",
  "../docs/mascots/transparent/wave.png": "classic-wave.png",
  "../brand/mark/brand-mark-on-light.svg": "mark-light.svg",
  "../brand/mark/brand-mark-on-dark.svg": "mark-dark.svg",
};

await rm(output, { recursive: true, force: true });
await cp(new URL("assets/", import.meta.url), new URL("assets/", output), { recursive: true });
await Promise.all(
  Object.entries(sharedAssets).map(([source, target]) =>
    cp(new URL(source, import.meta.url), new URL(`assets/${target}`, output)),
  ),
);

const castOutput = new URL("assets/cast/", output);
await mkdir(castOutput);
const castModules = ["stage", "passenger", "params", "actions", "geometry", "palettes", "springs"];
await Promise.all(
  castModules.map(async (name) => {
    const source = await readFile(
      new URL(`../packages/cast/src/${name}.ts`, import.meta.url),
      "utf8",
    );
    await writeFile(new URL(`${name}.js`, castOutput), stripTypeScriptTypes(source));
  }),
);

// Chromium can rerequest the tab icon on in-page navigation, including an offline handoff.
const creamMark = await readFile(new URL("assets/mark-dark.svg", output), "utf8");
const tile =
  '<path fill="#242424" d="M90 0C165 0 180 15 180 90S165 180 90 180 0 165 0 90 15 0 90 0Z"/>';
const iconBytes = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 180">${tile}<g transform="translate(7.2 7.2) scale(.92)">${creamMark}</g></svg>`,
);
await writeFile(new URL("assets/app-icon.svg", output), iconBytes);
const starOption = "--stars=";
const stars = Number(
  process.argv.find((arg) => arg.startsWith(starOption))?.slice(starOption.length),
);
const favicon = `data:image/svg+xml;base64,${iconBytes.toString("base64")}`;

await Promise.all(
  Object.entries(routes).map(async ([id, route]) => {
    const page = Object.hasOwn(heroLayouts, id)
      ? homepage
      : (docsPages[id] ?? appPages[id] ?? productPages[id]);
    const depth = route.split("/").length - 1;
    const prefix = "../".repeat(depth) || "./";
    const html = siteLayout({
      id,
      ...page,
      prefix,
      favicon,
      stars,
      content: page.render(prefix, id),
    });
    const target = new URL(route, output);
    await mkdir(new URL("./", target), { recursive: true });
    await writeFile(target, html);
  }),
);

// Keep links from earlier design reviews pointing to the single product page.
await Promise.all(
  ["fold-editorial", "field-manual", "heroes/broadsheet", "heroes/manifest"].map(async (slug) => {
    const directory = new URL(`${slug}/`, output);
    await mkdir(directory);
    await writeFile(
      new URL("index.html", directory),
      `<!doctype html><html lang="en"><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${"../".repeat(slug.split("/").length)}index.html"><title>Supaplane</title><p><a href="${"../".repeat(slug.split("/").length)}index.html">Continue to Supaplane</a></p></html>`,
    );
  }),
);

await buildWorkbench(new URL("workbench/", output));

console.log(
  `Built ${Object.keys(routes).length} pages and the interactive workbench in site/dist/`,
);
