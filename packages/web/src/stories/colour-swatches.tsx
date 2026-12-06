import type { ReactElement } from "react";

const swatches = [
  ["App surface", "--fold-bg-app"],
  ["Panel surface", "--fold-bg-panel"],
  ["Elevated surface", "--fold-bg-elevated"],
  ["Hover surface", "--fold-bg-hover"],
  ["Selected surface", "--fold-bg-selected"],
  ["Error surface", "--fold-bg-error"],
  ["Primary text", "--fold-text-primary"],
  ["Muted text", "--fold-text-muted"],
  ["Accent", "--fold-accent"],
  ["Keyboard focus", "--fold-border-focus"],
  ["Live", "--fold-state-live"],
  ["Landed", "--fold-state-landed"],
  ["Error", "--fold-state-error"],
] as const;

export function ColourSwatches(): ReactElement {
  return (
    <div className="my-6 grid gap-4 md:grid-cols-2">
      {["dark", "light"].map((theme) => (
        <section
          key={theme}
          data-theme={theme}
          aria-label={`${theme} theme colours`}
          className="rounded-xl border p-4"
          style={{
            backgroundColor: "var(--fold-bg-app)",
            borderColor: "var(--fold-border-hairline)",
            color: "var(--fold-text-primary)",
            fontFamily: "var(--font-sans)",
          }}
        >
          <div className="mb-3 text-sm font-semibold capitalize">{theme}</div>
          <ul className="m-0! grid list-none! gap-3 p-0!">
            {swatches.map(([label, token]) => (
              <li key={token} className="flex items-center gap-3">
                <span
                  aria-hidden="true"
                  className="size-8 shrink-0 rounded-md border"
                  style={{
                    backgroundColor: `var(${token})`,
                    borderColor: "var(--fold-border-control)",
                  }}
                />
                <span className="min-w-0 text-sm" style={{ color: "var(--fold-text-primary)" }}>
                  {label}
                  <span
                    className="block wrap-anywhere font-mono text-xs"
                    style={{ color: "var(--fold-text-muted)" }}
                  >
                    {token}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
