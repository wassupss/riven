// The folders a workspace is made of. A workspace's own folder is its primary root;
// worktrees added to it are extra roots. Normally there is only the primary one.
// Pure, so the rules are testable without the store.

/** The schema the persisted sessions are written in. 1: one folder per workspace.
 * 2: a workspace may hold extra roots (worktrees) and an active root. */
export const SESSION_SCHEMA = 2

/** The roots of a workspace: its own folder first, then the extra ones, deduped. */
export function rootsOf(primary: string, extra: readonly string[] | undefined): string[] {
  const out = [primary]
  for (const r of extra ?? []) if (!out.includes(r)) out.push(r)
  return out
}

/** The root new terminals, chats and explorers start in: the active one if it is
 * still a root of the workspace, otherwise the primary. */
export function activeRootOf(
  primary: string,
  extra: readonly string[] | undefined,
  active: string | null | undefined
): string {
  const all = rootsOf(primary, extra)
  return active && all.includes(active) ? active : primary
}

/** Adds a root. The primary folder and duplicates are not added twice. */
export function withRoot(primary: string, extra: readonly string[] | undefined, path: string): string[] {
  if (!path || path === primary) return [...(extra ?? [])]
  return (extra ?? []).includes(path) ? [...(extra ?? [])] : [...(extra ?? []), path]
}

/** Removes an extra root. The primary folder cannot be removed: it is the workspace. */
export function withoutRoot(extra: readonly string[] | undefined, path: string): string[] {
  return (extra ?? []).filter((r) => r !== path)
}

/**
 * Brings a persisted session up to SESSION_SCHEMA. A schema-1 session has no extra
 * roots, so it becomes a workspace with exactly its own folder: the fields are
 * filled with their explicit defaults rather than left to be read as missing.
 */
export function upgradeSession<T extends { extraRoots?: string[]; activeRoot?: string | null }>(
  session: T,
  schema: number | undefined
): T {
  if ((schema ?? 1) >= SESSION_SCHEMA) return session
  return { ...session, extraRoots: session.extraRoots ?? [], activeRoot: session.activeRoot ?? null }
}
