import { create } from 'zustand'

// Workspace folder -> the main checkout of its repo (null: not a git repo).
// Filled once per folder; the sidebar groups workspaces by it.
type WorktreeGroupsState = {
  /** undefined while loading, so a folder is requested once. */
  mainOf: Record<string, string | null | undefined>
  load: (folder: string) => void
}

export const useWorktreeGroups = create<WorktreeGroupsState>((set, get) => ({
  mainOf: {},
  load: (folder) => {
    if (folder in get().mainOf) return
    set((s) => ({ mainOf: { ...s.mainOf, [folder]: undefined } }))
    window.api.git
      .mainWorktree(folder)
      .then((r) => set((s) => ({ mainOf: { ...s.mainOf, [folder]: r.path } })))
      .catch(() => set((s) => ({ mainOf: { ...s.mainOf, [folder]: null } })))
  }
}))
