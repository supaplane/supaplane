import { useStartupRedirect } from "../src/use-startup-redirect.js";

export default function Index(): null {
  useStartupRedirect();
  return null;
}
