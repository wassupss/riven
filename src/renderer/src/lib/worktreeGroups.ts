// Sidebar grouping of workspaces by repo. Linked worktrees of one repo share a
// main checkout (`git worktree list`'s first entry), so they group under it.
// Pure, so the rule is testable without the sidebar.

export type WorkspaceGroup = {
  /** The main checkout's path, or the lone workspace's own path. */
  key: string
  /** Shown as the group header; only groups with 2+ members get one. */
  label: string
  members: string[]
}

/** Groups keep the order of their first member. A workspace with no known
 * main checkout (not a repo, or still loading) stands alone. */
export function groupWorkspaces(
  workspaces: readonly string[],
  mainOf: Readonly<Record<string, string | null | undefined>>,
  pathOf: (wid: string) => string
): WorkspaceGroup[] {
  const groups = new Map<string, WorkspaceGroup>()
  for (const ws of workspaces) {
    const folder = pathOf(ws)
    const main = mainOf[folder] ?? null
    const key = main ?? `solo:${ws}`
    let g = groups.get(key)
    if (!g) {
      g = { key, label: main ? baseName(main) : baseName(folder), members: [] }
      groups.set(key, g)
    }
    g.members.push(ws)
  }
  return [...groups.values()]
}

function baseName(p: string): string {
  const parts = p.replace(/\/+$/, '').split('/')
  return parts[parts.length - 1] || p
}
