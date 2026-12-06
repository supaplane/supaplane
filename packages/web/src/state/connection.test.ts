import { describe, expect, it } from "vitest";
import { rendererConnection, validateEndpoint, WorkbenchError } from "./connection.js";

describe("renderer daemon endpoint", () => {
  it("uses the desktop bridge for its daemon connection", async () => {
    await expect(
      rendererConnection(
        { protocol: "http:", host: "127.0.0.1:5179" },
        {
          getConnectionInfo: async () => ({
            endpoint: "ws://127.0.0.1:40123/ws",
            authToken: "test-token",
          }),
        },
      ),
    ).resolves.toEqual({
      endpoint: "ws://127.0.0.1:40123/ws",
      clientType: "desktop",
      authToken: "test-token",
    });
  });
  it.each([
    ["http:", "ws:"],
    ["https:", "wss:"],
  ])("uses the page origin for %s", async (protocol, expected) => {
    await expect(rendererConnection({ protocol, host: "localhost:5179" })).resolves.toEqual({
      endpoint: `${expected}//localhost:5179/ws`,
      clientType: "web",
    });
  });
  it("reports a missing desktop bridge instead of trying ws:///ws", async () => {
    await expect(rendererConnection({ protocol: "file:", host: "" })).rejects.toThrow(
      WorkbenchError,
    );
  });
  it.each([
    "https://example.com",
    "not a URL",
    "ws://user:pass@localhost/ws",
    "ws://localhost/ws#fragment",
  ])("rejects %s", (value) => {
    expect(() => validateEndpoint(value)).toThrow(WorkbenchError);
  });
});
