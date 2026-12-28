import { SessionStateSchema } from "@echohello/protocol";
import { expect, it } from "vitest";
import { providerActivity, providerBrand } from "./provider-activity.js";

const session = SessionStateSchema.parse({
  sessionId: "s",
  workspaceId: "w",
  providerId: "codex",
  startedAt: 0,
  updatedAt: 0,
  status: "waiting",
});
const old = {
  bindingId: "C1",
  providerId: "codex",
  participating: false,
  working: false,
  approvals: 0,
  recoverable: true,
};

it("preserves conversation identity and counts requests beyond the visible stack", () => {
  const bindings = [
    old,
    { ...old, bindingId: "H1", providerId: "claude", working: true, participating: true },
    { ...old, bindingId: "C2", recoverable: false },
    { ...old, bindingId: "P", providerId: "pi", working: true, participating: true },
    { ...old, bindingId: "O", providerId: "opencode", participating: true, approvals: 2 },
  ];
  const result = providerActivity(
    SessionStateSchema.parse({
      ...session,
      providerActivity: { selectedBindingId: "C2", bindings },
    }),
  );
  expect(result.visible.map((x) => x.bindingId)).toEqual(["C2", "H1", "P"]);
  expect(result).toMatchObject({ working: 2, approvals: 2, extra: 2 });
  expect(result.items.at(-1)).toMatchObject({ past: true, details: "Can resume" });
});
it("does not invent a binding or resume eligibility on selection", () => {
  const bindings = [{ ...old, recoverable: false }];
  const result = providerActivity({
    ...session,
    providerActivity: { selectedBindingId: null, bindings },
  });
  expect(result.items.map((x) => x.details)).toEqual(["New on send", "History only"]);
  expect(bindings).toHaveLength(1);
});
it("keeps legacy attention independent from activity", () => {
  expect(providerActivity(session)).toMatchObject({ working: 0, approvals: 0 });
  expect(
    providerActivity({
      ...session,
      status: "running",
      pendingPermission: { requestId: "1", reason: "", ts: 0, payload: null },
    }),
  ).toMatchObject({ working: 1, approvals: 1 });
  expect(providerBrand("constructor").mark).toBeUndefined();
});
