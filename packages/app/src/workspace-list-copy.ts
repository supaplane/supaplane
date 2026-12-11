/**
 * Next step when a connected phone has no workspaces.
 * Opening a directory on the computer registers the workspace. `supaplane agent` cannot start one.
 */
export function emptyWorkspaceNextStep(): string {
  return [
    "No workspaces yet.",
    "On your computer, open a directory in Supaplane.",
    "The workspace then appears in this list.",
  ].join(" ");
}
