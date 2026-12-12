import { desktopDemo, phoneTour } from "./apps.mjs";
import { hero } from "./hero.mjs";
import { principles, faq, downloadClosing } from "./launch-sections.mjs";

export const homepage = {
  title: "Supaplane",
  description:
    "Supaplane is a meta-harness for agents. Run agents across your workspaces and pick up the same session on desktop or phone.",
  render: (prefix, layout = "home") => `${hero(prefix, layout)}
  ${desktopDemo(prefix)}
  ${phoneTour(prefix)}
  ${principles(prefix)}
  ${faq(prefix)}
  ${downloadClosing(prefix)}`,
};
