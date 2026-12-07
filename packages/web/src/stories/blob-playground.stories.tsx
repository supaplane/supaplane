import type { Meta, StoryObj } from "@storybook/react-vite";
import { useRef, useState } from "react";
import blink from "../../../../docs/mascots/anim/blob-playground/blink.png";
import openEyes from "../../../../docs/mascots/anim/blob-playground/round-plane.png";
import walkClip from "../../../../docs/mascots/anim/blob-playground/walk2.webm";
import waveClip from "../../../../docs/mascots/anim/blob-playground/wave2.webm";
import pair from "../../../../docs/mascots/transparent/pair.png";
import round from "../../../../docs/mascots/transparent/round-plane.png";
import walker from "../../../../docs/mascots/transparent/walk-case.png";
import wave from "../../../../docs/mascots/transparent/wave.png";
import { Button } from "../components/button.js";
import "./blob-playground.css";

function BlobPlayground() {
  const [playing, setPlaying] = useState(false);
  const [clipError, setClipError] = useState(false);
  const walkVideo = useRef<HTMLVideoElement>(null);
  const waveVideo = useRef<HTMLVideoElement>(null);

  async function toggleMotion() {
    setPlaying(!playing);
    const clips = [walkVideo.current, waveVideo.current];
    if (playing) {
      for (const clip of clips) clip?.pause();
      return;
    }

    const results = await Promise.allSettled(clips.map((clip) => clip?.play()));
    setClipError(
      results.some(
        (result) =>
          result.status === "rejected" &&
          !(result.reason instanceof DOMException && result.reason.name === "AbortError"),
      ),
    );
  }

  return (
    <main className="blob-playground" data-playing={playing}>
      <header className="blob-header">
        <div>
          <h1>Blob animations</h1>
          <p>Original Supaplane landing experiments with raster passengers.</p>
        </div>
        <Button onClick={toggleMotion} aria-controls="blob-concourse blob-examples">
          {playing ? "Pause animations" : "Play animations"}
        </Button>
      </header>

      <section id="blob-concourse" className="blob-concourse" aria-label="Passenger crossing lanes">
        <div className="blob-lane">
          <img className="blob-mover" src={walker} alt="Passenger with a suitcase" />
          <div className="blob-mover blob-mover-slow">
            <img src={pair} alt="Two passengers together" />
          </div>
        </div>
        <div className="blob-lane">
          <div className="blob-mover blob-mover-fast">
            <img className="blob-bob" src={round} alt="Round passenger" />
          </div>
          <div className="blob-mover blob-mover-sway">
            <img className="blob-sway" src={wave} alt="Waving passenger" />
          </div>
        </div>
        <div className="blob-lane">
          <video
            ref={walkVideo}
            className="blob-mover blob-mover-walk"
            src={walkClip}
            poster={walker}
            muted
            loop
            playsInline
            preload="none"
            aria-hidden="true"
          />
        </div>
      </section>

      <section id="blob-examples" className="blob-examples" aria-label="Blink and wave examples">
        <figure>
          <div className="blob-example">
            <img src={openEyes} alt="Round passenger" />
            <img className="blob-blink" src={blink} alt="" />
          </div>
          <figcaption>Blink · two PNG frames</figcaption>
        </figure>
        <figure>
          <div className="blob-example">
            <video
              ref={waveVideo}
              src={waveClip}
              poster={wave}
              muted
              loop
              playsInline
              preload="none"
              aria-hidden="true"
            />
          </div>
          <figcaption>Wave · transparent WebM</figcaption>
        </figure>
      </section>
      {clipError && <p role="status">The video clips could not play in this browser.</p>}
    </main>
  );
}

const meta = {
  title: "Fold/Motion",
  component: BlobPlayground,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof BlobPlayground>;

export default meta;
type Story = StoryObj<typeof meta>;

export const BlobAnimations: Story = {};
