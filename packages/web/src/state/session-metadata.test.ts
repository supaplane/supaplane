import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionMetadataClient } from "./session-metadata.js";
import { splitSessions } from "./session-library.js";
import { initialWorkbench } from "./workbench.js";

type Request = ConstructorParameters<typeof SessionMetadataClient>[1];

describe("renderer session metadata", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  beforeEach(() => {
    const cache = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => cache.get(key) ?? null,
        setItem: (key: string, value: string) => cache.set(key, value),
      },
    });
  });
  afterEach(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });

  it("imports valid legacy rows once and accepts remote restores on reload", async () => {
    localStorage.setItem("supaplane:archive:first", '{"run":15,"bad":-1}');
    localStorage.setItem("supaplane:activity-reads:first", '{"run":14,"bad":"10"}');
    const remote = { reads: { run: 16 }, archives: { run: { version: 15, hidden: false } } };
    const request = vi.fn<Request>().mockResolvedValue(remote);
    const client = new SessionMetadataClient("first", request);
    expect(client.getSnapshot().archives.run?.hidden).toBe(true);
    await client.sync();
    expect(request).toHaveBeenCalledWith("first", { reads: { run: 14 }, legacy: { run: 15 } });
    const reloaded = new SessionMetadataClient("first", request);
    expect(reloaded.getSnapshot()).toEqual(remote);
    await reloaded.sync();
    expect(request).toHaveBeenLastCalledWith("first", {});
    expect(new SessionMetadataClient("second", request).getSnapshot().reads).toEqual({});
  });

  it("keeps offline edits until the next successful sync", async () => {
    const offline = vi.fn<Request>().mockRejectedValue("offline");
    const client = new SessionMetadataClient("first", offline);
    client.acknowledge({ run: 21 });
    expect(await client.change("run", 21, true)).toBe(true);
    const remote = { reads: { run: 21 }, archives: { run: { version: 21, hidden: true } } };
    const request = vi.fn<Request>().mockResolvedValue(remote);
    const reloaded = new SessionMetadataClient("first", request);
    expect(reloaded.getSnapshot()).toEqual(remote);
    await reloaded.sync();
    expect(request).toHaveBeenCalledWith("first", expect.objectContaining(remote));
    await reloaded.sync();
    expect(request).toHaveBeenLastCalledWith("first", {});
  });

  it("uses the daemon without storage and refuses to lose an offline archive", async () => {
    Reflect.deleteProperty(globalThis, "localStorage");
    const remote = { reads: {}, archives: { run: { version: 21, hidden: true } } };
    const request = vi.fn<Request>();
    request.mockResolvedValueOnce(remote);
    request.mockRejectedValue("offline");
    const client = new SessionMetadataClient("first", request);
    expect(await client.change("run", 21, true)).toBe(true);
    expect(await client.change("run", 21, false)).toBe(false);
    expect(client.getSnapshot()).toEqual(remote);
    client.acknowledge({ run: 21 });
    await client.sync();
    expect(client.getSnapshot().reads).toEqual({ run: 21 });
  });

  it("applies changes from a second renderer without uploading a cached archive", async () => {
    const remote = { reads: { run: 21 }, archives: { run: { version: 21, hidden: true } } };
    const restored = { reads: { run: 22 }, archives: { run: { version: 21, hidden: false } } };
    const request = vi.fn<Request>();
    request.mockResolvedValueOnce(remote);
    request.mockResolvedValueOnce(restored);
    const client = new SessionMetadataClient("first", request);
    await client.sync();
    expect(client.getSnapshot()).toEqual(remote);
    await client.sync();
    expect(request).toHaveBeenLastCalledWith("first", {});
    expect(client.getSnapshot()).toEqual(restored);
  });

  it("coalesces concurrent acknowledgements without losing edits to an older poll", async () => {
    const remote = {
      reads: { run: 22, other: 9 },
      archives: { run: { version: 22, hidden: true } },
    };
    const request = vi.fn<Request>();
    request.mockResolvedValueOnce({ reads: { other: 9 }, archives: {} });
    request.mockResolvedValue(remote);
    const client = new SessionMetadataClient("first", request);
    const poll = client.sync();
    client.acknowledge({ run: 21 });
    client.acknowledge({ run: 22 });
    client.acknowledge({ run: 19 });
    const edit = client.change("run", 22, true);
    await poll;
    expect(await edit).toBe(true);
    expect(request).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenLastCalledWith("first", {
      reads: { run: 22 },
      archives: remote.archives,
    });
    expect(client.getSnapshot()).toEqual(remote);
  });

  it("reveals an archived session when a newer transcript entry arrives", () => {
    const state = initialWorkbench();
    state.sessions = [
      {
        workspaceId: "ws",
        sessionId: "run",
        providerId: "test",
        status: "done",
        startedAt: 1,
        updatedAt: 20,
        forkCount: 0,
      },
    ];
    state.transcripts.run = [{ id: "msg", kind: "message", ts: 21, text: "New reply" }];
    expect(splitSessions(state, { run: 20 }).visible).toEqual(state.sessions);
    expect(splitSessions(state, { run: 21 }).archived).toEqual(state.sessions);
  });
});
