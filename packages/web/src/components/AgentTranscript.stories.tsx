import type { Meta, StoryObj } from "@storybook/react-vite";
import type { TranscriptEntry } from "../state/workbench.js";
import { AgentTranscript } from "./AgentTranscript.js";

function message(ts: number, text: string, render?: TranscriptEntry["render"]): TranscriptEntry {
  return { kind: "message", id: String(ts), ts, text, ...(render ? { render } : {}) };
}

const meta = {
  title: "Workbench/Agent transcript",
  component: AgentTranscript,
  decorators: [
    (Story) => (
      <div style={{ display: "grid", height: "85vh", gridTemplateRows: "minmax(0,1fr)" }}>
        <Story />
      </div>
    ),
  ],
  args: {
    sessionId: "costs",
    status: "idle",
    entries: [
      message(
        1,
        "Your **monthly costs** total $1,000. Switch the chart to annual costs to compare.",
      ),
      message(2, "Compute $600, storage $400.", {
        title: "Cost breakdown",
        fallback: "Compute $600, storage $400 per month.",
        height: 132,
        html: `<label><input type="checkbox" id="period"> Annual costs</label>
 <p><meter min="0" max="100" value="60"></meter> Compute <output id="compute">$600</output></p>
 <p><meter min="0" max="100" value="40"></meter> Storage <output id="storage">$400</output></p>
 <script>document.querySelector('#period').onchange = e => {
 const months=e.target.checked?12:1;
 document.querySelector('#compute').value='$'+600*months;
 document.querySelector('#storage').value='$'+400*months;
 }</script>`,
      }),
      message(3, "Compute accounts for **60%**. Try changing the reduction below."),
      message(4, "A 20% cut saves $120 monthly.", {
        title: "Savings calculator",
        fallback: "A 20% compute cut saves $120 monthly.",
        height: 100,
        html: `<label>Compute reduction <input type="range" min="0" max="100" value="20"></label>
 <p><output>20% saves $120 per month</output></p>
 <script>document.querySelector('input').oninput=e=>{
 const rate=e.target.value;
 document.querySelector('output').value=rate+'% saves $'+6*rate+' per month';
 }</script>`,
      }),
      message(5, "At the default **20%** reduction, annual savings are **$1,440**."),
    ],
  },
} satisfies Meta<typeof AgentTranscript>;
export default meta;
export const InteractiveCosts: StoryObj<typeof meta> = {};

import { MediaReader } from "./media-reply.js";
import type { MediaItem } from "@echohello/protocol";
const gallery: MediaItem[] = ["Before", "After"].map((label, i) => ({
  id: "10000000-0000-4000-8000-00000000000" + i,
  mime: "image/png",
  alt: label + " frame times",
}));
const sample: MediaItem = {
  id: "10000000-0000-4000-8000-000000000002",
  mime: "audio/wav",
  alt: "Short test tone",
  captions: "WEBVTT\n\n00:00.000 --> 00:01.000\n[440 Hz tone]",
};
async function demoMedia(_: string, id: string) {
  if (id === sample.id) {
    const buffer = new ArrayBuffer(8044);
    const bytes = new Uint8Array(buffer);
    const view = new DataView(buffer);
    bytes.set(new TextEncoder().encode("RIFF    WAVEfmt "));
    bytes.set(new TextEncoder().encode("data"), 36);
    for (const [offset, n] of [
      [4, 8036],
      [16, 16],
      [24, 8000],
      [28, 8000],
      [40, 8000],
    ] as const)
      view.setUint32(offset, n, true);
    bytes[20] = 1;
    bytes[22] = 1;
    bytes[32] = 1;
    bytes[34] = 8;
    for (let i = 0; i < 8000; i++)
      bytes[44 + i] = 128 + Math.round(14 * Math.sin(i * Math.PI * 0.11));
    return { mime: sample.mime, base64: btoa(String.fromCharCode(...bytes)) };
  }
  const canvas = document.createElement("canvas");
  canvas.width = 600;
  canvas.height = 310;
  const ctx = canvas.getContext("2d")!;
  const before = id === gallery[0]?.id;
  ctx.fillStyle = "#10202c";
  ctx.fillRect(0, 0, 600, 310);
  ctx.fillStyle = "#f6f7f8";
  ctx.font = "bold 30px system-ui";
  ctx.fillText(before ? "Before · 48 ms peak" : "After · 16 ms peak", 26, 50);
  ctx.fillStyle = before ? "#ffc276" : "#60dbbe";
  for (let i = 0; i < 18; i++) {
    const height = (before && i === 11 ? 48 : 10 + (i % 7)) * 4;
    ctx.fillRect(26 + i * 31, 280 - height, 22, height);
  }
  return { mime: "image/png", base64: canvas.toDataURL().split(",")[1] ?? "" };
}
export const InlineMedia: StoryObj<typeof meta> = {
  decorators: [
    (Story) => (
      <MediaReader.Provider value={{ sessionId: "costs", readMedia: demoMedia }}>
        <Story />
      </MediaReader.Provider>
    ),
  ],
  args: {
    entries: [
      message(1, "**Frame timing** across the same 18 frames."),
      { ...message(2, "Peak frame time fell by 32 ms."), media: gallery },
      message(3, "Play the **audio check** below."),
      { ...message(4, "One second at 440 Hz"), media: [sample] },
      message(5, "End of the run."),
    ],
  },
};
