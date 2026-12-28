import type { Meta, StoryObj } from "@storybook/react-vite";
import type { McpApp } from "@echohello/protocol";
import { useState } from "react";
import { AgentTranscript } from "./AgentTranscript.js";
import { AppConnection } from "./mcp-app.js";
import { Button } from "./button.js";

const app: McpApp = {
  id: "30000000-0000-4000-8000-000000000001",
  server: "tasks",
  entry: "today",
  actions: ["complete"],
  uri: "ui://tasks/today",
  arguments: {},
  result: {
    content: [],
    structuredContent: { tasks: ["Check frame timings", "Review gallery captions"] },
  },
  html: `<style>
 main{padding:20px;background:#182631;color:#f0f5fa;border-radius:12px}h2{margin:0 0 15px}
 button{display:block;background:transparent;border:0;border-top:1px solid #415460;color:inherit;text-align:left;width:100%;padding:16px 0;cursor:pointer;font:inherit}
 button:hover{color:#68e0ba}output{color:#9af0d4}
 </style><main><h2>Tasks for today</h2><div></div><output>Connecting…</output></main>
 <script>
 const send=message=>parent.postMessage({jsonrpc:"2.0",...message},"*");
 const statusLine=document.querySelector("output");
 let enabled=false;
 let seq=1;
 addEventListener("message",e=>{
 if(e.source!==parent)return;
 const msg=e.data;
 if(msg.id===1){
 enabled=Boolean(msg.result.hostCapabilities.serverTools);
 send({method:"ui/notifications/initialized"});
 }else if(msg.method==="ui/notifications/tool-result"){
 statusLine.textContent=enabled?"Choose a task to complete":"Read-only snapshot";
 msg.params.structuredContent.tasks.forEach((task,index)=>{
 const button=document.createElement("button");
 button.textContent="○  "+task;
 button.disabled=!enabled;
 button.onclick=()=>{statusLine.textContent="Waiting for approval";send({id:++seq,method:"tools/call",params:{name:"complete",arguments:{index}}});};
 document.querySelector("div").append(button);
 });
 send({method:"ui/notifications/size-changed",params:{height:document.querySelector("main").offsetHeight}});
 }else if(msg.id>1){
 statusLine.textContent=msg.error?msg.error.message:"Completed";
 if(msg.result){
 const button=document.querySelectorAll("button")[msg.result.structuredContent.index];
 button.disabled=true;button.textContent=button.textContent.replace("○","✓");
 }
 }
 });
 send({id:1,method:"ui/initialize",params:{appInfo:{name:"tasks",version:"1"},protocolVersion:"2026-01-26",appCapabilities:{}}});
 </script>`,
};
const appStatus = async () => true;
function Demo() {
  const [ready, setReady] = useState(true);
  const [count, setCount] = useState(0);
  return (
    <div style={{ height: "85vh", display: "grid", gridTemplateRows: "auto minmax(0,1fr)" }}>
      <div>
        <Button onClick={() => setReady(!ready)}>{ready ? "Disconnect" : "Reconnect"}</Button>{" "}
        Approved calls: {count}
      </div>
      <AppConnection.Provider
        value={{
          ready,
          sessionId: "demo",
          appStatus,
          callApp: async ({ tool }) => {
            setCount((value) => value + 1);
            return { content: [], structuredContent: tool.arguments };
          },
        }}
      >
        <AgentTranscript
          sessionId="demo"
          status="idle"
          entries={[
            { kind: "message", id: "a", ts: 1, text: "You have **two tasks** for today." },
            { kind: "message", id: "b", ts: 2, text: "Tasks", app },
            {
              kind: "message",
              id: "c",
              ts: 3,
              text: "Complete a task above or disconnect to see the **saved result**.",
            },
          ]}
        />
      </AppConnection.Provider>
    </div>
  );
}
const meta = { title: "Workbench/Agent transcript apps", component: Demo } satisfies Meta<
  typeof Demo
>;
export default meta;
export const EmbeddedTasks: StoryObj<typeof meta> = {};
