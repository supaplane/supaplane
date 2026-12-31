import { createHash } from "node:crypto";
import { lstat, readdir, readFile, readlink } from "node:fs/promises";
import { join } from "node:path";

import { AgentError, type SessionPolicy } from "@echohello/protocol";

/** ACP tool-call kinds that never write to disk or run commands. */
const READ_ONLY_ACP_KINDS = new Set(["read", "search", "think", "fetch"]);

/** Provider tool names that only read state. Anything else is denied in restricted modes. */
const READ_ONLY_TOOL_NAMES = new Set([
  "read",
  "glob",
  "grep",
  "ls",
  "notebookread",
  "websearch",
  "webfetch",
  "todoread",
  "todowrite",
  "exitplanmode",
]);

/** Environment variables that carry the daemon's master auth token. */
export const MASTER_TOKEN_ENV_KEYS: readonly string[] = [
  "SUPAPLANE_AUTH_TOKEN",
  "SUPAPLANE_DAEMON_AUTH_TOKEN",
];

const DELEGATION_TOOL_NAMES = new Set([
  "mcp__supaplane__worker_spawn",
  "mcp__supaplane__worker_message",
  "mcp__supaplane__worker_interrupt",
  "mcp__supaplane__worker_stop",
  "mcp__supaplane__worker_route_feedback",
  "mcp__supaplane__reviewer_spawn",
  "mcp__supaplane__coordinator_ensure",
]);

const COORDINATION_ALLOWED_TOOLS = new Set([
  "mcp__supaplane__project_list",
  "mcp__supaplane__worker_spawn",
  "mcp__supaplane__worker_list",
  "mcp__supaplane__worker_message",
  "mcp__supaplane__worker_interrupt",
  "mcp__supaplane__worker_stop",
  "mcp__supaplane__worker_route_feedback",
  "mcp__supaplane__reviewer_spawn",
  "mcp__supaplane__context_list",
  "mcp__supaplane__context_search",
  "mcp__supaplane__context_read",
  "mcp__supaplane__context_create",
  "mcp__supaplane__context_update",
  "mcp__supaplane__context_delete",
  "mcp__supaplane__html_render",
  "mcp__supaplane__media_post",
  "mcp__supaplane__mcp_app_open",
]);

const REVIEWER_ALLOWED_MCP_TOOLS = new Set([
  "mcp__supaplane__worker_report",
  "mcp__supaplane__context_list",
  "mcp__supaplane__context_search",
  "mcp__supaplane__context_read",
  "mcp__supaplane__html_render",
]);

export type PolicyDecision = { allowed: true } | { allowed: false; reason: string };

const SNAPSHOT_MAX_ENTRIES = 2000;
const SNAPSHOT_MAX_DEPTH = 12;
const SNAPSHOT_MAX_FILE_BYTES = 1024 * 1024;

/**
 * Deterministic, bounded snapshot of a non-git directory tree for restricted
 * sessions (the coordinator cwd is a plain directory). Throws when the tree
 * exceeds the bound so callers fail closed instead of guessing.
 */
export async function snapshotDirectoryTree(cwd: string): Promise<string> {
  const hash = createHash("sha256");
  let entries = 0;
  const visit = async (dir: string, rel: string, depth: number): Promise<void> => {
    if (depth > SNAPSHOT_MAX_DEPTH) {
      throw new AgentError({
        code: "forbidden",
        message: `Directory snapshot exceeds depth limit: ${cwd}`,
      });
    }
    const names = (await readdir(dir)).sort();
    for (const name of names) {
      entries += 1;
      if (entries > SNAPSHOT_MAX_ENTRIES) {
        throw new AgentError({
          code: "forbidden",
          message: `Directory snapshot exceeds entry limit: ${cwd}`,
        });
      }
      const full = join(dir, name);
      const relPath = rel.length === 0 ? name : `${rel}/${name}`;
      const info = await lstat(full);
      if (info.isSymbolicLink()) {
        hash.update(`l\0${relPath}\0${await readlink(full)}\0`);
      } else if (info.isDirectory()) {
        hash.update(`d\0${relPath}\0`);
        await visit(full, relPath, depth + 1);
      } else if (info.isFile()) {
        if (info.size > SNAPSHOT_MAX_FILE_BYTES) {
          throw new AgentError({
            code: "forbidden",
            message: `Directory snapshot exceeds file-size limit: ${full}`,
          });
        }
        const digest = createHash("sha256")
          .update(await readFile(full))
          .digest("hex");
        hash.update(`f\0${relPath}\0${String(info.size)}\0${digest}\0`);
      } else {
        hash.update(`o\0${relPath}\0`);
      }
    }
  };
  await visit(cwd, "", 0);
  return `dir:${hash.digest("hex")}`;
}

export interface ToolEvaluationInput {
  toolName?: string;
  toolKind?: string;
  title?: string;
}

/**
 * Layer-2 provider-native policy gate composed ahead of interactive permission
 * hooks. Enforces `coordination_only` and `read_only` restrictions uniformly
 * across Claude, ACP, and custom providers.
 */
export class SessionPolicyGate {
  readonly policy: SessionPolicy;

  constructor(policy: SessionPolicy) {
    this.policy = policy;
  }

  evaluateToolCall(input: ToolEvaluationInput): PolicyDecision {
    if (this.policy.executionMode === "read_write") {
      if (input.toolName !== undefined && !this.policy.allowDelegation) {
        const normalized = normalizeToolName(input.toolName);
        if (DELEGATION_TOOL_NAMES.has(normalized)) {
          return {
            allowed: false,
            reason: `Session policy denies delegation tool: ${input.toolName}`,
          };
        }
      }
      return { allowed: true };
    }

    const normalizedKind = input.toolKind?.trim().toLowerCase();
    const normalizedName = input.toolName !== undefined ? normalizeToolName(input.toolName) : "";
    const coordination = this.policy.executionMode === "coordination_only";
    const roleTools = coordination ? COORDINATION_ALLOWED_TOOLS : REVIEWER_ALLOWED_MCP_TOOLS;
    const label = input.toolName ?? input.toolKind ?? input.title ?? "unknown";
    const mode = coordination ? "Coordination-only" : "Read-only";

    if (normalizedName.length > 0) {
      if (roleTools.has(normalizedName) || READ_ONLY_TOOL_NAMES.has(normalizedName)) {
        return { allowed: true };
      }
      return { allowed: false, reason: `${mode} session cannot invoke tool: ${label}` };
    }
    if (normalizedKind !== undefined && READ_ONLY_ACP_KINDS.has(normalizedKind)) {
      return { allowed: true };
    }
    return {
      allowed: false,
      reason: `${mode} session cannot execute non-read-only tool (${label})`,
    };
  }
}

export function isMutatingAcpToolKind(kind: string | undefined): boolean {
  const normalizedKind = kind?.trim().toLowerCase();
  return normalizedKind === undefined || !READ_ONLY_ACP_KINDS.has(normalizedKind);
}

/**
 * Build a child process environment overlaid with session-scoped variables
 * while explicitly removing the daemon's master auth token.
 */
export function sanitizedSessionEnv(
  baseEnv: NodeJS.ProcessEnv,
  extraEnv?: Record<string, string>,
): Record<string, string> {
  const merged: Record<string, string> = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (value === undefined) continue;
    if (MASTER_TOKEN_ENV_KEYS.includes(key)) continue;
    merged[key] = value;
  }
  if (extraEnv !== undefined) {
    for (const [key, value] of Object.entries(extraEnv)) {
      if (MASTER_TOKEN_ENV_KEYS.includes(key)) continue;
      merged[key] = value;
    }
  }
  return merged;
}

/**
 * Run `spawn` with the master auth token hidden from `process.env`, for
 * libraries that copy the daemon's environment synchronously when spawning.
 */
export function withoutMasterTokenEnv<T>(spawn: () => T): T {
  const saved = new Map<string, string>();
  for (const key of MASTER_TOKEN_ENV_KEYS) {
    const value = process.env[key];
    if (value !== undefined) {
      saved.set(key, value);
      delete process.env[key];
    }
  }
  try {
    return spawn();
  } finally {
    for (const [key, value] of saved) process.env[key] = value;
  }
}

function normalizeToolName(value: string): string {
  return value.trim().toLowerCase();
}
