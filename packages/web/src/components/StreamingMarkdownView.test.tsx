import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StreamingMarkdownView } from "./StreamingMarkdownView.js";

describe("StreamingMarkdownView", () => {
  it("renders an unfinished Markdown span", () => {
    const markup = renderToStaticMarkup(<StreamingMarkdownView source="A **streaming reply" />);

    expect(markup).toMatch(/<strong[^>]*>streaming reply<\/strong>/);
  });

  it("suppresses embedded HTML and remote images", () => {
    const source = "<marquee>HTML</marquee>\n\n![Image](https://example.com/image.png)";
    const markup = renderToStaticMarkup(<StreamingMarkdownView source={source} />);

    expect(markup).not.toContain("<marquee");
    expect(markup).not.toContain("example.com/image.png");
  });

  it("keeps safe Markdown links available for transcript confirmation", () => {
    const markup = renderToStaticMarkup(
      <StreamingMarkdownView source="[Docs](https://example.com/docs)" />,
    );

    expect(markup).toContain('href="https://example.com/docs"');
  });
});
