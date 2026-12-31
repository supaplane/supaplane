import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";
import { defaultPolicyForRole } from "@echohello/protocol";

import type { SessionScopedEvent } from "./agent-sdk-types.js";
import { PermissionGate, respondToAcpPermission } from "./providers/acp/permission-decision.js";
import {
  sanitizedSessionEnv,
  SessionPolicyGate,
  snapshotDirectoryTree,
  withoutMasterTokenEnv,
} from "./session-policy-gate.js";

describe("SessionPolicyGate", () => {
  it("allows coordination tools and denies mutating tools in coordination_only mode", () => {
    const gate = new SessionPolicyGate(defaultPolicyForRole("coordinator"));

    expect(gate.evaluateToolCall({ toolName: "mcp__supaplane__worker_spawn" })).toEqual({
      allowed: true,
    });
    for (const name of [
      "context_list",
      "context_search",
      "context_read",
      "context_create",
      "context_update",
      "context_delete",
    ]) {
      expect(gate.evaluateToolCall({ toolName: `mcp__supaplane__${name}` }).allowed).toBe(true);
    }
    expect(gate.evaluateToolCall({ toolKind: "edit", title: "Edit file" }).allowed).toBe(false);
    expect(gate.evaluateToolCall({ toolKind: "delete", title: "Delete file" }).allowed).toBe(false);
    expect(gate.evaluateToolCall({ toolKind: "execute", title: "Run shell" }).allowed).toBe(false);
    expect(gate.evaluateToolCall({ toolName: "Write" }).allowed).toBe(false);
    expect(gate.evaluateToolCall({ toolName: "Bash" }).allowed).toBe(false);
  });

  it("allows worker_report and denies mutating and delegation tools in read_only mode", () => {
    const gate = new SessionPolicyGate(defaultPolicyForRole("reviewer"));

    expect(gate.evaluateToolCall({ toolName: "mcp__supaplane__worker_report" })).toEqual({
      allowed: true,
    });
    expect(gate.evaluateToolCall({ toolName: "Read" })).toEqual({ allowed: true });
    expect(gate.evaluateToolCall({ toolKind: "edit" }).allowed).toBe(false);
    expect(gate.evaluateToolCall({ toolKind: "execute" }).allowed).toBe(false);
    expect(gate.evaluateToolCall({ toolName: "mcp__supaplane__worker_spawn" }).allowed).toBe(false);
    for (const name of ["context_list", "context_search", "context_read"]) {
      expect(gate.evaluateToolCall({ toolName: `mcp__supaplane__${name}` }).allowed).toBe(true);
    }
    for (const name of ["context_create", "context_update", "context_delete"]) {
      expect(gate.evaluateToolCall({ toolName: `mcp__supaplane__${name}` }).allowed).toBe(false);
    }
  });

  it("denies unknown tools and kinds by default in restricted modes", () => {
    for (const role of ["coordinator", "reviewer"] as const) {
      const gate = new SessionPolicyGate(defaultPolicyForRole(role));
      expect(gate.evaluateToolCall({ toolName: "Grep" })).toEqual({ allowed: true });
      expect(gate.evaluateToolCall({ toolKind: "read" })).toEqual({ allowed: true });
      expect(gate.evaluateToolCall({ toolKind: "search" })).toEqual({ allowed: true });
      expect(gate.evaluateToolCall({ toolName: "SomeNewWriter" }).allowed).toBe(false);
      expect(gate.evaluateToolCall({ toolName: "mcp__other__mutate" }).allowed).toBe(false);
      expect(gate.evaluateToolCall({ toolKind: "move" }).allowed).toBe(false);
      expect(gate.evaluateToolCall({ toolKind: "other" }).allowed).toBe(false);
      expect(gate.evaluateToolCall({}).allowed).toBe(false);
      // A harmless-sounding title never grants access.
      expect(gate.evaluateToolCall({ title: "Read file" }).allowed).toBe(false);
    }
  });

  it("auto-rejects mutating ACP permission requests ahead of interactive and automatic hooks", async () => {
    const policyGate = new SessionPolicyGate(defaultPolicyForRole("reviewer"));
    const gate = new PermissionGate();
    const events: SessionScopedEvent[] = [];

    const outcome = await respondToAcpPermission({
      options: [
        { optionId: "allow", kind: "allow_once" },
        { optionId: "deny", kind: "reject_once" },
      ],
      approval: "automatic",
      requestId: "req-1",
      gate,
      emit: (event) => events.push(event),
      reason: "Edit src/index.ts",
      payload: { toolCall: { kind: "edit" } },
      now: 100,
      policyGate,
      toolKind: "edit",
    });

    expect(outcome).toEqual({ outcome: "selected", optionId: "deny" });
    expect(gate.list()).toEqual([]);
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe("error");
  });

  it("strips the daemon master auth token from child session env", () => {
    const env = sanitizedSessionEnv(
      {
        PATH: "/usr/bin",
        SUPAPLANE_AUTH_TOKEN: "master-secret",
        SUPAPLANE_DAEMON_AUTH_TOKEN: "master-secret",
      },
      {
        SUPAPLANE_CAPABILITY_TOKEN: "cap_test",
        SUPAPLANE_AUTH_TOKEN: "should-not-pass",
        SUPAPLANE_DAEMON_AUTH_TOKEN: "should-not-pass",
      },
    );

    expect(env.PATH).toBe("/usr/bin");
    expect(env.SUPAPLANE_CAPABILITY_TOKEN).toBe("cap_test");
    expect(env.SUPAPLANE_AUTH_TOKEN).toBeUndefined();
    expect(env.SUPAPLANE_DAEMON_AUTH_TOKEN).toBeUndefined();
  });

  it("hides the master auth token from process.env only while spawning", () => {
    const previous = process.env.SUPAPLANE_AUTH_TOKEN;
    process.env.SUPAPLANE_AUTH_TOKEN = "master-secret";
    try {
      const seen = withoutMasterTokenEnv(() => process.env.SUPAPLANE_AUTH_TOKEN);
      expect(seen).toBeUndefined();
      expect(process.env.SUPAPLANE_AUTH_TOKEN).toBe("master-secret");
    } finally {
      if (previous === undefined) delete process.env.SUPAPLANE_AUTH_TOKEN;
      else process.env.SUPAPLANE_AUTH_TOKEN = previous;
    }
  });
});

describe("snapshotDirectoryTree", () => {
  it("detects same-length content edits and fails closed on oversized files", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "supaplane-dir-snapshot-"));
    const file = join(cwd, "artifact.bin");
    try {
      await writeFile(file, Buffer.alloc(1024 * 1024, "a"));
      const before = await snapshotDirectoryTree(cwd);
      await writeFile(file, Buffer.alloc(1024 * 1024, "b"));
      expect(await snapshotDirectoryTree(cwd)).not.toBe(before);

      await writeFile(file, Buffer.alloc(1024 * 1024 + 1));
      await expect(snapshotDirectoryTree(cwd)).rejects.toThrow(/file-size limit/);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});
