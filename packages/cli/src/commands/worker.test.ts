import { SupaplaneClient } from "@echohello/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { workerCommand } from "./worker.js";

const originalCapabilityUrl = process.env.SUPAPLANE_COORDINATION_URL;
const originalCapabilityToken = process.env.SUPAPLANE_CAPABILITY_TOKEN;

function restoreEnvironment(): void {
  if (originalCapabilityUrl === undefined) {
    delete process.env.SUPAPLANE_COORDINATION_URL;
  } else {
    process.env.SUPAPLANE_COORDINATION_URL = originalCapabilityUrl;
  }
  if (originalCapabilityToken === undefined) {
    delete process.env.SUPAPLANE_CAPABILITY_TOKEN;
  } else {
    process.env.SUPAPLANE_CAPABILITY_TOKEN = originalCapabilityToken;
  }
}

function preventMasterConnection(): ReturnType<typeof vi.spyOn> {
  return vi.spyOn(SupaplaneClient.prototype, "connect").mockResolvedValue(undefined as never);
}

describe("worker capability RPC fallback", () => {
  beforeEach(() => {
    process.env.SUPAPLANE_COORDINATION_URL = "http://127.0.0.1:17687/api/coordination/rpc";
    process.env.SUPAPLANE_CAPABILITY_TOKEN = "cap-test";
    vi.spyOn(process.stdout, "write").mockReturnValue(true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    restoreEnvironment();
  });

  it.each([
    ["null", null],
    ["undefined", undefined],
  ] as const)(
    "does not open a master client when a configured report RPC returns %s",
    async (_label, result) => {
      const fetchRpc = vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(JSON.stringify({ ok: true, result }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
      const masterConnect = preventMasterConnection();
      const masterReport = vi
        .spyOn(SupaplaneClient.prototype, "submitWorkerReport")
        .mockResolvedValue({ report: { reportId: "master-report" } } as never);

      await expect(
        workerCommand.parseAsync(["report", "--kind", "done", "--summary", "Complete", "--json"], {
          from: "user",
        }),
      ).rejects.toMatchObject({
        code: "internal",
        message: "Coordination RPC worker.report returned no result",
      });

      expect(fetchRpc).toHaveBeenCalledOnce();
      expect(masterConnect).not.toHaveBeenCalled();
      expect(masterReport).not.toHaveBeenCalled();
    },
  );

  it("rejects route-feedback without content before using either client", async () => {
    const fetchRpc = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("capability RPC must not be called"));
    const masterConnect = preventMasterConnection();

    await expect(
      workerCommand.parseAsync(["route-feedback", "worker-1"], { from: "user" }),
    ).rejects.toMatchObject({
      code: "bad_request",
      message: "Feedback requires feedback text, findings, or verification entries.",
    });

    expect(fetchRpc).not.toHaveBeenCalled();
    expect(masterConnect).not.toHaveBeenCalled();
  });
});
