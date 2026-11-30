// Parent/child layout of workspaces in the sidebar. The parent is derived from
// git, never stored: a linked worktree sits under the main checkout of its repo
// when that checkout is open. Nothing here touches branches or folders.
// Pure, so the rules are testable without the sidebar.

/** child wid -> parent wid. */
export type Parents = Readonly<Record<string, string>>

/** The rail's flat order, with each row's depth and how many children it has. */
export type TreeRow = { ws: string; depth: number; childCount: number }

/** The main checkout's workspace is the parent of every other open workspace of
 * the same repo. A main checkout with no open workspace leaves its worktrees at
 * the top level. */
export function derivedParents(
  open: readonly string[],
  mainOf: Readonly<Record<string, string | null | undefined>>,
  pathOf: (wid: string) => string
): Record<string, string> {
  const byPath = new Map<string, string>()
  for (const ws of open) {
    const p = pathOf(ws)
    if (!byPath.has(p)) byPath.set(p, ws)
  }
  const parents: Record<string, string> = {}
  for (const ws of open) {
    const folder = pathOf(ws)
    const main = mainOf[folder]
    if (!main || main === folder) continue
    const parent = byPath.get(main)
    if (parent && parent !== ws) parents[ws] = parent
  }
  return parents
}

/** The rail order with children placed under their parent. A workspace whose
 * parent is not open is a root. A collapsed parent keeps its children out of the
 * rows but still reports childCount. */
export function flattenTree(
  open: readonly string[],
  parents: Parents,
  collapsed: ReadonlySet<string>
): TreeRow[] {
  const openSet = new Set(open)
  const parentOf = (ws: string): string | null => {
    const p = parents[ws]
    return p && p !== ws && openSet.has(p) ? p : null
  }
  const kids = new Map<string, string[]>()
  for (const ws of open) {
    const p = parentOf(ws)
    if (p) kids.set(p, [...(kids.get(p) ?? []), ws])
  }
  const rows: TreeRow[] = []
  const seen = new Set<string>()
  const visit = (ws: string, depth: number): void => {
    if (seen.has(ws)) return // a cycle in stored data must not loop
    seen.add(ws)
    const children = kids.get(ws) ?? []
    rows.push({ ws, depth, childCount: children.length })
    if (collapsed.has(ws)) return
    for (const c of children) visit(c, depth + 1)
  }
  for (const ws of open) if (!parentOf(ws)) visit(ws, 0)
  return rows
}
