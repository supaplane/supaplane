import {
  DaemonError,
  type ContextSecretField,
  type ContextSecretWarning,
} from "@echohello/protocol";

/** A credential pattern scanned before any context entry is persisted. */
export interface SecretRule {
  readonly ruleId: string;
  readonly pattern: string;
  readonly flags: string;
}

/** Common credential shapes. Rules never return the matched value to callers. */
export const CONTEXT_SECRET_RULES: readonly SecretRule[] = [
  {
    ruleId: "aws_access_key_id",
    pattern: "\\b(?:AKIA|ASIA|AGPA|AIDA|AROA)[0-9A-Z]{16}\\b",
    flags: "g",
  },
  {
    ruleId: "aws_secret_access_key",
    pattern: "(?:aws_secret_access_key|aws-secret-access-key)\\s*[:=]\\s*[\"']?[A-Za-z0-9/+=]{32,}",
    flags: "gi",
  },
  { ruleId: "gcp_api_key", pattern: "\\bAIza[0-9A-Za-z_-]{35}\\b", flags: "g" },
  { ruleId: "github_token", pattern: "\\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\\b", flags: "g" },
  {
    ruleId: "github_fine_grained_token",
    pattern: "\\bgithub_pat_[A-Za-z0-9_]{20,}\\b",
    flags: "g",
  },
  { ruleId: "gitlab_token", pattern: "\\bglpat-[A-Za-z0-9_-]{16,}\\b", flags: "g" },
  { ruleId: "slack_token", pattern: "\\bxox[baprs]-[A-Za-z0-9-]{10,}\\b", flags: "g" },
  { ruleId: "openai_api_key", pattern: "\\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\\b", flags: "g" },
  { ruleId: "anthropic_api_key", pattern: "\\bsk-ant-[A-Za-z0-9_-]{20,}\\b", flags: "g" },
  { ruleId: "bearer_token", pattern: "\\bbearer\\s+[A-Za-z0-9._~+/-]{20,}=*", flags: "gi" },
  {
    ruleId: "secret_assignment",
    pattern:
      "\\b(?:api[_-]?key|secret[_-]?key|access[_-]?token|auth[_-]?token|password|passwd|client[_-]?secret)\\b\\s*[:=]\\s*[\"']?[A-Za-z0-9/_+.=-]{16,}",
    flags: "gi",
  },
  {
    // Consume the whole block, including an unterminated tail, so no key body survives.
    ruleId: "pem_private_key",
    pattern:
      "-----BEGIN(?:\\s+[A-Z0-9]+)*\\s+PRIVATE KEY-----[\\s\\S]*?(?:-----END(?:\\s+[A-Z0-9]+)*\\s+PRIVATE KEY-----|$)",
    flags: "g",
  },
  {
    ruleId: "uri_credentials",
    pattern: "\\b[a-z][a-z0-9+.-]*:\\/\\/[^\\s/:@]+:[^\\s/@]+@",
    flags: "gi",
  },
];

export interface ContextSecretScanInput {
  readonly title: string;
  readonly summary: string;
  readonly body: string;
  readonly tags?: readonly string[];
}

export interface ContextSecretScanResult {
  readonly violations: ContextSecretWarning[];
  readonly redacted: Required<ContextSecretScanInput>;
}

type ScalarField = Exclude<ContextSecretField, "tags">;
const SCALAR_FIELDS: readonly ScalarField[] = ["title", "summary", "body"];

function countMatches(value: string, rule: SecretRule): number {
  return Array.from(value.matchAll(new RegExp(rule.pattern, rule.flags))).length;
}

function redact(value: string, rule: SecretRule): string {
  return value.replace(new RegExp(rule.pattern, rule.flags), `[REDACTED:${rule.ruleId}]`);
}

/** Scans every persisted field, including tags, without exposing matched values. */
export function scanContextSecrets(input: ContextSecretScanInput): ContextSecretScanResult {
  const violations: ContextSecretWarning[] = [];
  const redacted = {
    title: input.title,
    summary: input.summary,
    body: input.body,
    tags: [...(input.tags ?? [])],
  };

  for (const field of SCALAR_FIELDS) {
    const original = input[field];
    for (const rule of CONTEXT_SECRET_RULES) {
      const count = countMatches(original, rule);
      if (count === 0) continue;
      violations.push({ ruleId: rule.ruleId, field, count });
      redacted[field] = redact(redacted[field], rule);
    }
  }

  const originalTags = input.tags ?? [];
  for (const rule of CONTEXT_SECRET_RULES) {
    let count = 0;
    for (const tag of originalTags) count += countMatches(tag, rule);
    if (count === 0) continue;
    violations.push({ ruleId: rule.ruleId, field: "tags", count });
    redacted.tags = redacted.tags.map((tag) => redact(tag, rule));
  }

  return { violations, redacted };
}

/** Reject secrets by default, or return bounded-input-safe redacted text on request. */
export function applySecretGuard(
  input: ContextSecretScanInput,
  options: { redactSecrets: boolean },
): { value: ContextSecretScanInput; warnings: ContextSecretWarning[] } {
  const scan = scanContextSecrets(input);
  if (scan.violations.length === 0) return { value: input, warnings: [] };
  if (options.redactSecrets) return { value: scan.redacted, warnings: scan.violations };
  throw new DaemonError({
    code: "bad_request",
    message: "Context entry contains credential-like content; pass redactSecrets to redact it",
    details: { reason: "secret_detected", violations: scan.violations },
  });
}
