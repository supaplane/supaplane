import { FileTree, useFileTree } from "@pierre/trees/react";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { DiffView } from "./components/DiffView.js";

interface ReviewFile {
  path: string;
  before: string;
  after: string;
}
interface ReviewData {
  files: ReviewFile[];
  selectedPath: string;
  light: boolean;
}
type Layout = "split" | "unified";
const SMOKE_POLL_MS = 40;

class ReviewLoadError extends Error {}

function report(message: string) {
  const host = window as Window & { ipc?: { postMessage: (value: string) => void } };
  host.ipc?.postMessage(message);
}

function Review({ data }: { data: ReviewData }) {
  const [layout, setLayout] = useState<Layout>("split");
  const [selectedPath, setSelectedPath] = useState(data.selectedPath);
  const file = data.files.find((item) => item.path === selectedPath);
  const { model } = useFileTree({
    paths: data.files.map(({ path }) => path),
    initialSelectedPaths: [data.selectedPath],
    initialExpansion: "open",
    search: true,
    gitStatus: data.files.map(({ path }) => ({ path, status: "modified" })),
    onSelectionChange(paths) {
      const path = paths.at(-1);
      if (path && data.files.some((item) => item.path === path)) setSelectedPath(path);
    },
  });
  useEffect(() => {
    if (!file || window.location.hash !== "#smoke") return;
    const timer = window.setInterval(() => {
      const diff = document.querySelector("diffs-container")?.shadowRoot;
      if (
        document.documentElement.dataset.theme !== "light" ||
        !diff?.textContent?.includes(file.path)
      ) {
        return;
      }
      const diffType = diff.querySelector("pre[data-diff-type]")?.getAttribute("data-diff-type");
      const additions = diff.querySelectorAll('[data-line][data-line-type="change-addition"]');
      const deletions = diff.querySelectorAll('[data-line][data-line-type="change-deletion"]');
      const coloured = [...additions, ...deletions].some((line) =>
        line.querySelector("span[style]"),
      );
      if (
        diffType !== (layout === "split" ? "split" : "single") ||
        additions.length === 0 ||
        deletions.length === 0 ||
        !coloured
      ) {
        return;
      }
      const tree = document.querySelector(".review-tree")?.shadowRoot;
      const rows = [...(tree?.querySelectorAll<HTMLButtonElement>("button[data-item-path]") ?? [])];
      const alternate = data.files.find((candidate) => candidate.path !== data.selectedPath);
      if (!alternate || !rows.some((row) => row.dataset.itemPath === alternate.path)) return;
      if (file.path === data.selectedPath) {
        rows.find((row) => row.dataset.itemPath === alternate.path)?.click();
        return;
      }
      if (
        !rows.some(
          (row) => row.dataset.itemPath === file.path && row.hasAttribute("data-item-selected"),
        )
      ) {
        return;
      }
      window.clearInterval(timer);
      report(`review:${layout}`);
    }, SMOKE_POLL_MS);
    return () => window.clearInterval(timer);
  }, [data, file, layout]);

  function changeLayout() {
    setLayout(layout === "split" ? "unified" : "split");
  }
  return (
    <>
      <header>
        <span>Changed files</span>
        <button id="diff-layout" type="button" onClick={changeLayout}>
          {layout === "split" ? "Unified" : "Split"}
        </button>
      </header>
      <FileTree model={model} className="review-tree" aria-label="Changed files" />
      <section>
        {file && (
          <DiffView
            name={file.path}
            before={file.before}
            after={file.after}
            layout={layout}
            theme={data.light ? "pierre-light" : "pierre-dark"}
          />
        )}
      </section>
    </>
  );
}

const container = document.getElementById("review");
if (container) {
  const root = createRoot(container);
  try {
    const response = await fetch("./files.json", { cache: "no-store" });
    if (!response.ok) throw new ReviewLoadError("Diff is no longer available");
    const data = (await response.json()) as ReviewData;
    document.documentElement.dataset.theme = data.light ? "light" : "dark";
    root.render(<Review data={data} />);
  } catch {
    root.render(<p role="status">The diff could not be loaded.</p>);
    report("review:error");
  }
}
