// The env files riven offers to open from a workspace's root. riven never reads
// or stores their values: it only lists the files that exist and opens them.
// Each worktree has its own copy (see .worktreeinclude), so the file at the
// workspace root is the one that worktree uses.
export const ENV_FILE_NAMES = ['.env', '.env.local'] as const

export function envFilesIn(
  entries: readonly { name: string; path: string; isDirectory: boolean }[]
): { name: string; path: string }[] {
  const byName = new Map(entries.filter((e) => !e.isDirectory).map((e) => [e.name, e.path]))
  return ENV_FILE_NAMES.flatMap((name) => {
    const path = byName.get(name)
    return path ? [{ name, path }] : []
  })
}
