import { describe, expect, it } from "vitest";

import { canSendFollowUp, shouldSendQueuedFollowUp } from "./chat-follow-up.js";

const queued = { text: "Check the changes", automatic: true };

describe("chat follow-ups", () => {
  it("releases the queue when the active turn finishes", () => {
    expect(shouldSendQueuedFollowUp(queued, "running", "idle")).toBe(true);
    expect(shouldSendQueuedFollowUp(queued, "waiting", "done")).toBe(true);
  });

  it("waits while an approval is pending and preserves a draft after a failure", () => {
    expect(shouldSendQueuedFollowUp(queued, "running", "waiting")).toBe(false);
    expect(shouldSendQueuedFollowUp(queued, "running", "error")).toBe(false);
    expect(canSendFollowUp("waiting")).toBe(false);
    expect(canSendFollowUp("error")).toBe(true);
  });

  it("does not release on an idle snapshot or after reconnecting", () => {
    expect(shouldSendQueuedFollowUp(queued, undefined, "idle")).toBe(false);
    expect(shouldSendQueuedFollowUp(queued, "idle", "idle")).toBe(false);
    expect(shouldSendQueuedFollowUp({ ...queued, automatic: false }, "running", "idle")).toBe(
      false,
    );
  });
});
