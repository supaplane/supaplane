import { describe, expect, it } from "vitest";
import {
  AgentError,
  DaemonError,
  ErrorCodeSchema,
  ProviderError,
  SupaplaneError,
  SupaplaneErrorPayloadSchema,
} from "./errors.js";

describe("SupaplaneError", () => {
  it("keeps the code, message and details it was built with", () => {
    const error = new SupaplaneError({
      code: "conflict",
      message: "agent already exists",
      details: { agentId: "a1" },
    });

    expect(error.name).toBe("SupaplaneError");
    expect(error.code).toBe("conflict");
    expect(error.message).toBe("agent already exists");
    expect(error.details).toEqual({ agentId: "a1" });
  });

  it("passes a cause through to the native Error", () => {
    const cause = new Error("socket closed");
    const error = new SupaplaneError({ code: "internal", message: "wrapped", cause });

    expect(error.cause).toBe(cause);
  });

  it("omits the cause when none is given", () => {
    const error = new SupaplaneError({ code: "unknown", message: "plain" });

    expect(error.cause).toBeUndefined();
  });

  it("serialises to a payload that parses against the wire schema", () => {
    const error = new SupaplaneError({
      code: "timeout",
      message: "took too long",
      details: { ms: 5000 },
    });

    const payload = error.toPayload();

    expect(payload).toEqual({
      code: "timeout",
      message: "took too long",
      details: { ms: 5000 },
      stack: error.stack,
    });
    expect(SupaplaneErrorPayloadSchema.parse(payload)).toEqual(payload);
  });
});

describe("layer errors", () => {
  it("defaults DaemonError and AgentError to internal", () => {
    expect(new DaemonError({ message: "boom" })).toMatchObject({
      name: "DaemonError",
      code: "internal",
    });
    expect(new AgentError({ message: "boom" })).toMatchObject({
      name: "AgentError",
      code: "internal",
    });
  });

  it("defaults ProviderError to provider_error", () => {
    expect(new ProviderError({ message: "boom" })).toMatchObject({
      name: "ProviderError",
      code: "provider_error",
    });
  });

  it("lets a caller override the default code", () => {
    const error = new DaemonError({ message: "missing", code: "not_found" });

    expect(error.code).toBe("not_found");
    expect(error).toBeInstanceOf(SupaplaneError);
  });

  it("keeps layer errors serialisable as SupaplaneError payloads", () => {
    const error = new ProviderError({ message: "down", code: "provider_unavailable" });

    expect(error.toPayload()).toMatchObject({
      code: "provider_unavailable",
      message: "down",
    });
  });
});

describe("ErrorCodeSchema", () => {
  it("rejects codes outside the shared set", () => {
    expect(ErrorCodeSchema.safeParse("provider_error").success).toBe(true);
    expect(ErrorCodeSchema.safeParse("exploded").success).toBe(false);
  });
});
