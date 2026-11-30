import { create } from 'zustand'

// Workspace folder -> the main checkout of its repo (null: not a git repo).
// Filled once per folder; the sidebar groups workspaces by it.
type WorktreeGroupsState = {
  /** undefined while loading, so a folder is requested once. */
  mainOf: Record<string, string | null | undefined>
  /** Main checkout -> every checkout of that repo, main first. Refreshed while the
   * sidebar is up, because an agent makes its worktree without anyone opening it. */
  trees: Record<string, WorktreeItem[] | undefined>
  load: (folder: string) => void
  refreshTree: (main: string) => void
}

export type WorktreeItem = { path: string; branch: string | null }

export const useWorktreeGroups = create<WorktreeGroupsState>((set, get) => ({
  mainOf: {},
  trees: {},
  load: (folder) => {
    if (folder in get().mainOf) return
    set((s) => ({ mainOf: { ...s.mainOf, [folder]: undefined } }))
    window.api.git
      .mainWorktree(folder)
      .then((r) => set((s) => ({ mainOf: { ...s.mainOf, [folder]: r.path } })))
      .catch(() => set((s) => ({ mainOf: { ...s.mainOf, [folder]: null } })))
  },
  refreshTree: (main) => {
    window.api.git
      .worktrees(main)
      .then((r) => set((s) => ({ trees: { ...s.trees, [main]: r.items } })))
      .catch(() => {})
  }
}))
