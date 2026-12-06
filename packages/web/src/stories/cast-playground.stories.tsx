/* eslint-disable react/iframe-missing-sandbox -- The bundled Cast page needs scripts and its origin for module loading and clipboard access. */
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Button } from "../components/button.js";

const PLAYGROUND = "./cast/index.html#lab";

function CastPlayground() {
  const [playing, setPlaying] = useState(
    () => !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );

  if (!playing) {
    return (
      <div className="grid h-dvh place-items-center bg-fold-bg p-6 text-fold-text">
        <div className="max-w-sm text-center">
          <p className="mb-4">The playground uses continuous animation.</p>
          <Button onClick={() => setPlaying(true)}>Start Cast playground</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-dvh flex-col bg-fold-bg text-fold-text">
      <div className="flex justify-end border-b border-fold-border bg-fold-panel px-4 py-2">
        <a
          className="inline-flex min-h-11 items-center rounded-md px-2 text-sm text-fold-accent underline underline-offset-4"
          href={PLAYGROUND}
          target="_blank"
          rel="noopener noreferrer"
        >
          Open playground in a new tab
        </a>
      </div>
      <iframe
        className="min-h-0 flex-1 border-0"
        src={PLAYGROUND}
        title="Cast animation playground"
        sandbox="allow-scripts allow-same-origin allow-downloads"
        allow="clipboard-write"
      />
    </div>
  );
}

const meta = {
  title: "Fold/Cast",
  component: CastPlayground,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof CastPlayground>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};
