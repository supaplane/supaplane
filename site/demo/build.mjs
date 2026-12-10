// oxlint-disable import/no-nodejs-modules -- Use the renderer's existing toolchain in the static build.
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const localPath = (path) => fileURLToPath(new URL(path, import.meta.url));
const fromWeb = createRequire(new URL("../../packages/web/package.json", import.meta.url));

export async function buildWorkbench(output) {
  const { build } = await import(pathToFileURL(fromWeb.resolve("vite")).href);
  await build({
    configFile: localPath("../../packages/web/vite.config.ts"),
    root: localPath("./"),
    base: "./",
    publicDir: false,
    css: { postcss: localPath("../../packages/web/") },
    resolve: {
      alias: [
        { find: "./components/inspection-pane.js", replacement: localPath("demo-inspector.tsx") },
        { find: "./state/use-workbench.js", replacement: localPath("use-sample-workbench.ts") },
        { find: /^react-dom$/, replacement: fromWeb.resolve("react-dom") },
        { find: /^react-dom\/client$/, replacement: fromWeb.resolve("react-dom/client") },
        { find: /^react\/jsx-runtime$/, replacement: fromWeb.resolve("react/jsx-runtime") },
        { find: /^react$/, replacement: fromWeb.resolve("react") },
      ],
    },
    build: { outDir: fileURLToPath(output), sourcemap: false, reportCompressedSize: false },
    logLevel: "warn",
  });
}
