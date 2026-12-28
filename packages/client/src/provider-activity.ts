import type { SessionState } from "@echohello/protocol";

const brands = {
  codex: ["Codex", "#6251ae", "#7361c4"],
  claude: ["Claude Code", "#be5432", "#c55d39"],
  opencode: ["OpenCode", "#357a64", "#377c66"],
  cursor: ["Cursor", "#435465", "#435465"],
  pi: ["Pi", "#8d563f", "#8d563f"],
} as const;

export function providerBrand(providerId: string): {
  mark: keyof typeof brands | undefined;
  label: string;
  light: string;
  dark: string;
} {
  const id = providerId.toLowerCase();
  const mark = Object.hasOwn(brands, id) ? (id as keyof typeof brands) : undefined;
  const [label, light, dark] = mark
    ? brands[mark]
    : ([providerId || "Agent", "#435465", "#435465"] as const);
  return { mark, label, light, dark };
}

type Binding = NonNullable<SessionState["providerActivity"]>["bindings"][number];
type ActivityItem = Binding & { selected: boolean; past: boolean; details: string };
interface Activity {
  items: ActivityItem[];
  visible: ActivityItem[];
  extra: number;
  working: number;
  approvals: number;
}
const visibleLimit = 3;
export function providerActivity(session: SessionState): Activity {
  const { providerActivity: activity, status, providerId } = session;
  const selectedId = activity ? activity.selectedBindingId : session.sessionId;
  const bindings = activity?.bindings ?? [
    {
      bindingId: session.sessionId,
      providerId,
      participating: status === "running" || status === "waiting",
      working: status === "running",
      approvals: session.pendingPermissionCount ?? Number(!!session.pendingPermission),
      recoverable: false,
    },
  ];
  const items = bindings.map((binding) => {
    const selected = binding.bindingId === selectedId;
    const past = !selected && !binding.participating && !binding.working && !binding.approvals;
    const details = [
      selected && "Next send",
      binding.working && "Working",
      binding.approvals && `${binding.approvals} awaiting approval`,
      binding.participating && !binding.working && !binding.approvals && "Waiting",
      !activity && !binding.participating && status,
      binding.recoverable ? "Can resume" : past && "History only",
    ]
      .filter(Boolean)
      .join(" · ");
    return { ...binding, selected, past, details };
  });
  if (selectedId === null) {
    items.unshift({
      providerId,
      bindingId: "",
      selected: true,
      past: false,
      participating: false,
      working: false,
      approvals: 0,
      recoverable: false,
      details: "New on send",
    });
  }
  const rank = (item: ActivityItem): number => Number(!item.selected) + Number(item.past);
  items.sort((left, right) => rank(left) - rank(right));
  return {
    items,
    visible: items.slice(0, visibleLimit),
    extra: Math.max(0, items.length - visibleLimit),
    working: items.filter((item) => item.working).length,
    approvals: items.reduce((total, item) => total + item.approvals, 0),
  };
}
