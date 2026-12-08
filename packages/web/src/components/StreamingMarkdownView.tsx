import type { ReactElement } from "react";
import { Markdown } from "@pierre/words/react";

const HIDDEN_ELEMENTS = ["img"];

export function StreamingMarkdownView({ source }: { source: string }): ReactElement {
  return (
    <Markdown
      className="markdown-body"
      isAnimating
      disallowedElements={HIDDEN_ELEMENTS}
      controls={false}
      lineNumbers={false}
    >
      {source}
    </Markdown>
  );
}
