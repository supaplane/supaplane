import type { SessionState } from "@echohello/protocol";

const providerBrands = {
  anthropic: { label: "Anthropic", mark: "claude" },
  claude: { label: "Claude", mark: "claude" },
  codex: { label: "Codex", mark: "codex" },
  cursor: { label: "Cursor", mark: "cursor" },
  gemini: { label: "Gemini", mark: "gemini" },
  "gemini-cli": { label: "Gemini", mark: "gemini" },
  google: { label: "Google", mark: "gemini" },
  openai: { label: "OpenAI", mark: "openai" },
  opencode: { label: "OpenCode", mark: "opencode" },
} as const;

type ProviderBrand = (typeof providerBrands)[keyof typeof providerBrands];
export type ModelMark = ProviderBrand["mark"];

function providerBrand(id: string): ProviderBrand | undefined {
  return Object.hasOwn(providerBrands, id)
    ? providerBrands[id as keyof typeof providerBrands]
    : undefined;
}

export function chatModel(session: Pick<SessionState, "providerId" | "modelId">): {
  label: string;
  mark?: ModelMark;
} {
  const provider = session.providerId.toLowerCase();
  const model = session.modelId?.trim();
  const brand = providerBrand(provider);
  if (!model) {
    return {
      label: brand?.label ?? (session.providerId || "Provider default"),
      ...(brand && { mark: brand.mark }),
    };
  }

  const slash = model.lastIndexOf("/");
  const id = model.slice(slash + 1);
  const vendor = slash >= 0 ? model.slice(0, slash).toLowerCase() : undefined;
  const claude = /^(?:claude-)?(sonnet|opus|haiku)(?=[-.]|$)/i.exec(id);
  if (claude && (/^claude-/i.test(id) || provider === "claude" || vendor === "anthropic")) {
    const name = id.replace(/^claude-/i, "");
    const versioned = /^(sonnet|opus|haiku)(?:-(\d)(?:[-.](\d))?)?(?:-\d{8})?$/i.exec(name);
    if (versioned) {
      const [, familyId = name, major, minor] = versioned;
      const family = familyId.charAt(0).toUpperCase() + familyId.slice(1).toLowerCase();
      const version = [major, minor].filter(Boolean).join(".");
      return { label: [`Claude ${family}`, version].filter(Boolean).join(" "), mark: "claude" };
    }
    return { label: id, mark: "claude" };
  }
  if (/^(?:codex|gpt-[\w.-]*-codex)(?:-|$)/i.test(id)) return { label: id, mark: "codex" };
  if (/^(?:gpt-|o[134](?:-|$))/i.test(id)) return { label: id, mark: "openai" };
  if (/^gemini-/i.test(id)) return { label: id, mark: "gemini" };
  const vendorMark = vendor && providerBrand(vendor)?.mark;
  return { label: model, ...(vendorMark && { mark: vendorMark }) };
}
