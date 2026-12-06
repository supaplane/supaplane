import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SupaplaneClient } from "@echohello/client";
import { describe, expect, it } from "vitest";

import { type DaemonHandle, startDaemon } from "../../daemon.js";

describe("daemon e2e: web renderer", () => {
  it("serves the renderer and accepts its WebSocket connection on the same origin", async () => {
    const root = await mkdtemp(join(tmpdir(), "supaplane-e2e-web-"));
    const webRoot = join(root, "web");
    let daemon: DaemonHandle | undefined;
    let client: SupaplaneClient | undefined;
    try {
      await mkdir(webRoot);
      await writeFile(
        join(webRoot, "index.html"),
        '<script type="module" src="./app.js"></script>',
      );
      await writeFile(join(webRoot, "app.js"), 'document.title = "Supaplane";');
      daemon = await startDaemon({
        config: { listenPort: 0, logLevel: "error" },
        supaplaneHome: join(root, "data"),
        webRoot,
      });
      const { port } = daemon.httpServer.address() as AddressInfo;
      const origin = `http://127.0.0.1:${port}`;
      const page = await fetch(origin);
      expect(page.ok).toBe(true);
      expect(await page.text()).toContain("./app.js");
      const asset = await fetch(new URL("/app.js", origin));
      expect(asset.ok).toBe(true);
      expect(await asset.text()).toContain("Supaplane");

      client = new SupaplaneClient({
        endpoint: `ws://127.0.0.1:${port}/ws`,
        clientId: "e2e-web-client",
        clientType: "web",
        reconnect: false,
      });
      const { serverId } = await client.connect();
      const health = await fetch(new URL("/api/health", origin));
      expect(await health.json()).toMatchObject({ status: "ok", serverId });

      await daemon.stop();
      daemon = undefined;
    } finally {
      client?.close();
      await daemon?.stop();
      await rm(root, { force: true, recursive: true });
    }
  });
});
