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
