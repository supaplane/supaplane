import { describe, expect, it } from "vitest";

import { emptyWorkspaceNextStep } from "./workspace-list-copy.js";

describe("empty workspace list", () => {
  it("tells the phone to open a directory on the computer", () => {
    const copy = emptyWorkspaceNextStep();
    expect(copy).toContain("No workspaces yet");
    expect(copy).toContain("On your computer, open a directory in Supaplane");
    expect(copy).toContain("appears in this list");
    expect(copy).not.toContain("agent start");
    expect(copy).not.toContain("supaplane agent");
  });
});
