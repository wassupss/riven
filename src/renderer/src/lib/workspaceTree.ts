// Parent/child nesting of workspaces in the sidebar. A child is a workspace
// whose parent is another open workspace of the same repo. Nesting only changes
// how the rail shows them; it does not touch git branches or the folders.
// Pure, so the rules are testable without the sidebar.

/** child wid -> parent wid. */
export type Parents = Readonly<Record<string, string>>

/** The rail's flat order, with each row's depth and how many children it has. */
export type TreeRow = { ws: string; depth: number; childCount: number }

/** Can `parent` be the parent of `child`? Same repo, both open, no cycle. */
export function canAdopt(
  child: string,
  parent: string,
  parents: Parents,
  open: readonly string[],
  mainOf: Readonly<Record<string, string | null | undefined>>,
  pathOf: (wid: string) => string
): boolean {
  if (child === parent) return false
  if (!open.includes(child) || !open.includes(parent)) return false
  const main = mainOf[pathOf(child)]
  if (!main || mainOf[pathOf(parent)] !== main) return false
  // Walk up from the candidate: reaching the child means the link would close a loop.
  let cur: string | undefined = parent
  for (let guard = 0; cur !== undefined && guard <= open.length; guard++) {
    if (cur === child) return false
    cur = parents[cur]
  }
  return true
}

/** The rail order with children placed under their parent. A workspace whose
 * parent is not open (closed, or never set) is a root. A collapsed parent keeps
 * its children out of the rows but still reports childCount. */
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
