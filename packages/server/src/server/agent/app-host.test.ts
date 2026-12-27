import { describe, expect, it } from "vitest";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppHost } from "./app-host.js";
import { HandleStore } from "./handle-store.js";

// A local newline-delimited JSON-RPC peer exercises the actual SDK transport.
const fixture = `
const lines=require("node:readline").createInterface({input:process.stdin});
lines.on("line",line=>{
 const {id,method,params}=JSON.parse(line);
 if(id===undefined)return;
 const actions=["complete","private","unlisted"].map(name=>({name,inputSchema:{type:"object"},_meta:{ui:{visibility:[name==="private"?"model":"app"]}}}));
 const result=method==="initialize"?{protocolVersion:params.protocolVersion,capabilities:{tools:{},resources:{}},serverInfo:{name:"fixture",version:"1"}}:
 method==="tools/list"?{tools:[{name:"list",inputSchema:{type:"object"},annotations:{readOnlyHint:true},_meta:{ui:{resourceUri:"ui://tasks/list"}}},...actions]}:
 method==="resources/read"?{contents:[{uri:params.uri,mimeType:"text/html;profile=mcp-app",text:"<p>Tasks</p>"}]}:
 {content:[{type:"text",text:params.name}],structuredContent:{tasks:["Check charts"]}};
 console.log(JSON.stringify({id,jsonrpc:"2.0",result}));
});
`;
function makeHost(script = fixture) {
  return new AppHost([
    {
      id: "tasks",
      entry: "list",
      command: process.execPath,
      args: ["-e", script],
      actions: ["complete", "private"],
    },
  ]);
}
const input = { server: "tasks", arguments: {} };
describe("MCP App host", () => {
  it("binds calls to the original live session, server and app-visible actions", async () => {
    const host = makeHost();
    try {
      const app = await host.open("s", input);
      expect(app.actions).toEqual(["complete"]);
      expect(app.result.structuredContent).toEqual({ tasks: ["Check charts"] });
      const request = {
        sessionId: "s",
        appId: app.id,
        tool: { name: "complete", arguments: { task: 1 } },
      };
      expect(host.connected("s", app.id)).toBe(true);
      await expect(host.call({ ...request, sessionId: "other" })).rejects.toThrow();
      await expect(
        host.call({ ...request, tool: { name: "private", arguments: {} } }),
      ).rejects.toThrow();
      await expect(
        host.call({ ...request, tool: { name: "unlisted", arguments: {} } }),
      ).rejects.toThrow();
      expect((await host.call(request)).content).toEqual([{ type: "text", text: "complete" }]);
      const cwd = await mkdtemp(join(tmpdir(), "app-replay-"));
      const handle = { provider: "claude", sessionId: "provider" };
      await new HandleStore(cwd).saveReply(cwd, handle, [
        { type: "message.final", sessionId: "s", partId: app.id, ts: 1, text: "Tasks", app },
      ]);
      const restored = await new HandleStore(cwd).loadReply(cwd, handle, "resumed");
      expect(restored[0]?.app).toEqual(app);
      expect(host.connected("resumed", app.id)).toBe(false);
      await host.dispose("s");
      await expect(host.call(request)).rejects.toThrow();
    } finally {
      await host.dispose("s");
    }
  });
  it.each([
    ["params.uri", '"ui://wrong"'],
    ["text/html;profile=mcp-app", "text/html"],
    ["readOnlyHint:true", "readOnlyHint:false"],
  ])("rejects invalid resource or entry %s", async (from, to) => {
    const host = makeHost(fixture.replace(from, to));
    try {
      await expect(host.open("s", input)).rejects.toThrow("denied");
    } finally {
      await host.dispose("s");
    }
  });
  it("rejects unconfigured servers", async () => {
    await expect(makeHost().open("s", { ...input, server: "other" })).rejects.toThrow("denied");
  });
});
