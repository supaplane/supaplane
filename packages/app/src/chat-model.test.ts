import { describe, expect, it } from "vitest";

import { chatModel } from "./chat-model.js";

describe("chatModel", () => {
  it("uses the model brand even when the session uses an aggregator", () => {
    expect(
      chatModel({ providerId: "opencode", modelId: "anthropic/claude-sonnet-4-5-20250929" }),
    ).toEqual({ label: "Claude Sonnet 4.5", mark: "claude" });
    expect(chatModel({ providerId: "opencode", modelId: "openai/gpt-5.3-codex" })).toEqual({
      label: "gpt-5.3-codex",
      mark: "codex",
    });
  });

  it("distinguishes an explicit model from a provider default", () => {
    expect(chatModel({ providerId: "claude", modelId: "opus" })).toEqual({
      label: "Claude Opus",
      mark: "claude",
    });
    expect(chatModel({ providerId: "claude" })).toEqual({ label: "Claude", mark: "claude" });
  });

  it("keeps an unrecognised model ID and uses the generic mark", () => {
    expect(chatModel({ providerId: "opencode", modelId: "local/custom-code-7b" })).toEqual({
      label: "local/custom-code-7b",
    });
  });
});
