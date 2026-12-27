import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { isAbsolute } from "node:path";
import { z } from "zod";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
  AgentError,
  AppCallSchema,
  AppOpenSchema,
  AppResultSchema,
  McpAppSchema,
  type AppOpen,
  AppIdentitySchema,
} from "@echohello/protocol";

const name = AppOpenSchema.shape.server;
export const AppConfigSchema = z
  .object({
    id: name,
    command: z.string().refine(isAbsolute),
    args: z.array(z.string()).default([]),
    entry: name,
    actions: z.array(name).max(32).default([]),
  })
  .strict();
type Config = z.infer<typeof AppConfigSchema>;
const mime = "text/html;profile=mcp-app";
const metadata = z.object({
  ui: z
    .object({
      resourceUri: z.string().startsWith("ui://").max(512).optional(),
      visibility: z.array(z.enum(["app", "model"])).optional(),
    })
    .optional(),
  "ui/resourceUri": z.string().startsWith("ui://").max(512).optional(),
});
function denied(): never {
  throw new AgentError({ code: "forbidden", message: "App unavailable or action denied." });
}

async function connect(config: Config) {
  const client = new Client(
    { name: "supaplane", version: "1" },
    { capabilities: { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: [mime] } } } },
  );
  try {
    await client.connect(
      new StdioClientTransport({
        command: config.command,
        args: config.args,
        cwd: homedir(),
        stderr: "ignore",
      }),
    );
    return client;
  } catch {
    await client.close();
    return denied();
  }
}
type Peer = Pick<Client, "listTools" | "callTool" | "readResource" | "close" | "onclose">;
interface LiveApp {
  sessionId: string;
  client: Peer;
  actions: string[];
  busy: boolean;
}
export class AppHost {
  readonly #live = new Map<string, LiveApp>();
  readonly #configs: Config[];
  readonly #connect: (config: Config) => Promise<Peer>;
  constructor(configs: Config[], factory: (config: Config) => Promise<Peer> = connect) {
    this.#configs = configs;
    this.#connect = factory;
  }
  get servers() {
    return this.#configs.map((c) => c.id);
  }
  #opening = 0;
  async open(sessionId: string, input: AppOpen) {
    if (this.#opening + this.#live.size >= 16) return denied();
    this.#opening++;
    try {
      return await this.#start(sessionId, input);
    } finally {
      this.#opening--;
    }
  }
  async #start(sessionId: string, input: AppOpen) {
    const request = AppOpenSchema.parse(input);
    const config = this.#configs.find((c) => c.id === request.server);
    if (!config) return denied();
    const client = await this.#connect(config);
    const id = randomUUID();
    let closed = false;
    client.onclose = () => {
      closed = true;
      this.#live.delete(id);
    };
    try {
      const { tools } = await client.listTools();
      const entry = tools.find((t) => t.name === config.entry);
      const meta = metadata.parse(entry?._meta ?? {});
      const uri = meta.ui?.resourceUri ?? meta["ui/resourceUri"];
      if (
        !entry ||
        !uri ||
        entry.annotations?.readOnlyHint !== true ||
        meta.ui?.visibility?.includes("model") === false
      )
        return denied();
      const actions = tools
        .filter(
          (t) =>
            config.actions.includes(t.name) &&
            metadata.parse(t._meta ?? {}).ui?.visibility?.includes("app") !== false,
        )
        .map((t) => t.name);
      const resource = await client.readResource({ uri });
      const doc = resource.contents.find((r) => r.uri === uri && r.mimeType === mime);
      if (!doc || !("text" in doc) || typeof doc.text !== "string" || doc.text.length > 524288)
        return denied();
      const result = AppResultSchema.parse(
        await client.callTool({ name: config.entry, arguments: request.arguments }),
      );
      if (result.isError || closed) return denied();
      const app = McpAppSchema.parse({
        ...request,
        id,
        entry: config.entry,
        actions,
        uri,
        html: doc.text,
        result,
      });
      this.#live.set(id, { sessionId, actions, client, busy: false });
      return app;
    } catch {
      await client.close();
      return denied();
    }
  }
  connected(sessionId: string, id: string) {
    return this.#live.get(id)?.sessionId === sessionId;
  }
  status(input: unknown) {
    const { sessionId, appId } = AppIdentitySchema.parse(input);
    return { connected: this.connected(sessionId, appId) };
  }
  async call(input: unknown) {
    const { sessionId, appId, tool } = AppCallSchema.parse(input);
    const live = this.#live.get(appId);
    if (!live || live.busy || live.sessionId !== sessionId || !live.actions.includes(tool.name))
      return denied();
    live.busy = true;
    try {
      return AppResultSchema.parse(await live.client.callTool(tool));
    } catch {
      return denied();
    } finally {
      live.busy = false;
    }
  }
  async dispose(sessionId: string) {
    await Promise.all(
      [...this.#live].map(async ([id, live]) => {
        if (live.sessionId !== sessionId) return;
        this.#live.delete(id);
        await live.client.close();
      }),
    );
  }
}
