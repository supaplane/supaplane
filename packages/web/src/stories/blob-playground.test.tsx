import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import meta from "./blob-playground.stories.js";

const BlobPlayground = meta.component;

describe("Blob Animations", () => {
  it("starts paused and offers one control for the lanes and examples", () => {
    const markup = renderToStaticMarkup(<BlobPlayground />);

    expect(markup).toContain('data-playing="false"');
    expect(markup).toContain('aria-controls="blob-concourse blob-examples"');
    expect(markup).toContain(">Play animations</button>");
    expect(markup).toContain('id="blob-concourse"');
    expect(markup).toContain('id="blob-examples"');
  });

  it("shows a still for each silent clip before playback", () => {
    const markup = renderToStaticMarkup(<BlobPlayground />);
    const videos = markup.match(/<video[^>]*>/g) ?? [];

    expect(videos).toHaveLength(2);
    for (const video of videos) {
      expect(video).toContain('poster="');
      expect(video).toContain('muted=""');
      expect(video).toContain('preload="none"');
      expect(video).not.toContain("autoplay");
    }
  });
});
