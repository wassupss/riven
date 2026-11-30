import { create } from 'zustand'
import { evictWorkspace } from './agentEdits'
import type { PanelBg } from './panelBackground'
import { activeRootOf, rootsOf, SESSION_SCHEMA, upgradeSession, withRoot, withoutRoot } from '../lib/roots'

// The editor model store registers here (avoids a session ↔ modelStore import
// cycle) so closeWorkspace can dispose models that were open only in the closed
// workspace instead of leaking them.
let orphanModelDisposer: ((paths: string[]) => void) | null = null
export function setOrphanModelDisposer(fn: (paths: string[]) => void): void {
  orphanModelDisposer = fn
}

// Per-workspace session. Each workspace keeps its own editor tabs, active file,
// preview URL and dockview layout (the arrangement of explorer/editor/terminals/
// preview panels). Inactive workspaces stay mounted (hidden) so terminals live.

// Per-chat-pane state — the SINGLE SOURCE OF TRUTH for restoring a chat pane,
// stored in the workspace tree (sessions.json) so it can never desync from the
// dock layout (both are saved together). Replaces the old flat localStorage keys.
export interface PaneState {
  model?: string
  mode?: string
  session?: string | null // CLI session id (for resume)
  // Which CLI that session belongs to (terminal panes). Absent = claude, which is
  // all a terminal could resume before Codex was supported.
  cli?: 'claude' | 'codex' | null
  agent?: string | null // custom agent (.claude/agents)
  // Role/persona for this pane (agent-group member). Sent as a SYSTEM prompt at
  // spawn (--append-system-prompt) instead of burning a real turn priming the
  // agent, so it costs no conversation and survives restarts.
  persona?: string
  avatar?: string | null // colour override ("glyph.color" | "none")
  title?: string // pinned tab title
  log?: unknown[] // transcript (Msg[]), capped
  // The user opened this pane themselves, so it must start as an empty
  // conversation — never adopt the workspace's most recent session (see the
  // adopt effect in CliChatPanel). Set once at creation and kept for the pane's life.
  fresh?: boolean
  // A terminal the user chose to show on paired phones (state/remoteTerms). Off
  // unless turned on from the tab's menu; a phone cannot set it.
  remoteShare?: boolean
  // This panel's background (state/panelBackground PaneBg): absent = its
  // kind's default, 'none', or its own. Saved here so it survives restarts and
  // goes wherever the panel goes, a popped-out window included.
  bg?: PanelBg | 'none'
}

export interface Session {
  openTabs: string[]
  activePath: string | null
  previewUrl: string
  dockLayout: unknown | null // dockview SerializedDockview
  // Folders besides the workspace's own (its primary root): worktrees added to it.
  // Empty for every workspace until one is added (schema 2, lib/roots.ts).
  extraRoots?: string[]
  // Where new terminals, chats and explorers start; null: the primary root.
  activeRoot?: string | null
  panes?: Record<string, PaneState> // chatKey → pane state (the tree)
  // Agent-group rosters for this workspace. Kept HERE, beside the panes they
  // name, rather than in localStorage: the two used to be separate stores, so a
  // profile switch or a cleared site data left groups pointing at panes that no
  // longer existed (and vice versa). Shape mirrors state/agentGroups.
  // Goal boards this workspace's groups are working on (see state/goals). A
  // goal is work, not activity, so unlike the group timeline it is kept.
  goals?: unknown[]
  // Pipeline runs started in this workspace (see state/pipelineRuns). Persisted
  // so the panel's tabs survive a restart; a run that was still going when the
  // app closed is marked interrupted on load, because its loop died with it.
  runs?: unknown[]
  // Scheduled agent jobs for this workspace (see state/jobs). Beside the panes
  // they target, for the same reason the groups are: a job pointing at a pane
  // from a session tree it was never stored with is a job that cannot run.
  jobs?: unknown[]
  groups?: Array<{
    group: string
    members: Array<{
      name: string
      persona: string | null
      cli?: 'claude' | 'codex'
      model: string
      parent: number | null
      chatKey: string
      avatar?: string | null
      agent?: string | null
    }>
  }>
}

// Every pane id the session tree remembers, across all workspaces: the pane-state
// keys AND the saved dock layouts. Used to seed the pane-id counter, which lives in
// per-origin localStorage and so can otherwise fall behind this (shared) file and
// re-issue an id whose state is still here.
export function allPersistedPaneIds(sessions: Record<string, Session>): string[] {
  const out: string[] = []
  for (const s of Object.values(sessions)) {
    for (const id of Object.keys(s.panes ?? {})) out.push(id)
    const panels = (s.dockLayout as { panels?: Record<string, unknown> } | null)?.panels
    if (panels) out.push(...Object.keys(panels))
  }
  return out
}

const emptySession = (): Session => ({
  openTabs: [],
  activePath: null,
  previewUrl: '',
  dockLayout: null,
  panes: {}
})

// ---- pane state (single source of truth) ------------------------------------
// Legacy flat-localStorage keys, read as a one-time fallback so existing sessions
// migrate seamlessly; new writes go into the workspace tree.
function legacy(chatKey: string, prefix: string): string | undefined {
  try {
    return localStorage.getItem(`${prefix}:${chatKey}`) ?? undefined
  } catch {
    return undefined
  }
}
export function loadPaneState(wid: string, chatKey: string): PaneState {
  const rec = useSession.getState().sessions[wid]?.panes?.[chatKey]
  let legacyLog: unknown[] | undefined
  if (!rec?.log) {
    try {
      const raw = localStorage.getItem(`chatlog:${chatKey}`)
      if (raw) legacyLog = JSON.parse(raw) as unknown[]
    } catch {
      /* ignore */
    }
  }
  return {
    model: rec?.model ?? legacy(chatKey, 'chatmodel'),
    mode: rec?.mode ?? legacy(chatKey, 'chatmode'),
    session: rec?.session ?? legacy(chatKey, 'chatsession') ?? null,
    agent: rec?.agent ?? legacy(chatKey, 'chatagent') ?? null,
    avatar: rec?.avatar ?? legacy(chatKey, 'chatavatar') ?? null,
    title: rec?.title ?? legacy(chatKey, 'chattitle'),
    log: rec?.log ?? legacyLog,
    // NB: this object is a whitelist — a field missing here is invisible to the
    // panel no matter what the tree holds. `fresh` was written by addChat and
    // dropped here, so every new pane still looked adoptable and reopened the
    // workspace's most recent conversation.
    fresh: rec?.fresh,
    // Which CLI the pane's conversation belongs to (a Codex chat pane, or the
    // agent a terminal was last running) — without it every pane reads as Claude.
    cli: rec?.cli ?? null,
    persona: rec?.persona,
    remoteShare: rec?.remoteShare === true
  }
}
export function setPaneState(wid: string, chatKey: string, patch: Partial<PaneState>): void {
  useSession.setState((st) => {
    if (isGone(st, wid)) return {}
    const s = st.sessions[wid] ?? emptySession()
    const panes = { ...(s.panes ?? {}), [chatKey]: { ...(s.panes?.[chatKey] ?? {}), ...patch } }
    return { sessions: { ...st.sessions, [wid]: { ...s, panes } } }
  })
}
export function clearPaneState(wid: string, chatKey: string): void {
  useSession.setState((st) => {
    const s = st.sessions[wid]
    if (!s?.panes?.[chatKey]) return {}
    const panes = { ...s.panes }
    delete panes[chatKey]
    return { sessions: { ...st.sessions, [wid]: { ...s, panes } } }
  })
  for (const p of ['chatlog', 'chatmodel', 'chatmode', 'chatsession', 'chattitle', 'chatavatar', 'chatagent']) {
    try {
      localStorage.removeItem(`${p}:${chatKey}`)
    } catch {
      /* ignore */
    }
  }
}
// Find which workspace holds a pane (chatKeys are globally unique). Falls back to
// the active workspace for a not-yet-recorded pane.
export function widForPane(chatKey: string): string | null {
  const st = useSession.getState()
  for (const [wid, s] of Object.entries(st.sessions)) if (s.panes?.[chatKey]) return wid
  return st.activeWorkspace
}

interface PersistShape {
  /** lib/roots SESSION_SCHEMA this file was written in; missing means 1. */
  schema?: number
  openWorkspaces: string[]
  activeWorkspace: string | null
  sessions: Record<string, Session>
  recents?: string[]
  names?: Record<string, string>
  colors?: Record<string, string>
  spaces?: Record<string, string>
  spaceOf?: Record<string, string>
}

interface SessionState {
  ready: boolean
  openWorkspaces: string[]
  activeWorkspace: string | null
  sessions: Record<string, Session>
  recents: string[] // most-recently-opened workspace paths (MRU), for reopening
  // Custom display names, keyed by wid. Absent ⇒ the folder name is used.
  names: Record<string, string>
  // Per-workspace dot colour (an avatar colour index, or AVATAR_NONE). Drives the
  // rail dot AND its busy pulse. Absent ⇒ the default accent.
  colors: Record<string, string>
  // Spaces: a plain grouping above the workspaces. spaces = id -> name; spaceOf = wid -> id.
  spaces: Record<string, string>
  spaceOf: Record<string, string>
  hydrate: (data: PersistShape) => void
  // Open (or, with forceNew, always add another instance of) a folder path.
  openWorkspace: (path: string, forceNew?: boolean) => void
  closeWorkspace: (wid: string) => void
  setActiveWorkspace: (wid: string) => void
  // Move a workspace card up/down in the rail (drag reorder).
  reorderWorkspace: (from: number, to: number) => void
  renameWorkspace: (wid: string, name: string) => void
  setWorkspaceColor: (wid: string, spec: string | null) => void
  // Spaces: a new one takes the workspace; a workspace moves between spaces or out.
  createSpaceFor: (wid: string) => void
  moveToSpace: (wid: string, spaceId: string | null) => void
  renameSpace: (spaceId: string, name: string) => void
  removeSpace: (spaceId: string) => void
  // A workspace's folders: add a worktree as a root, remove one, pick the active one.
  addRoot: (wid: string, path: string) => void
  removeRoot: (wid: string, path: string) => void
  setActiveRoot: (wid: string, path: string | null) => void
  patch: (wid: string, p: Partial<Session>) => void
  openFile: (path: string) => void
  openFileIn: (ws: string | null, path: string) => void
  closeTab: (path: string) => void
  reorderTabs: (from: number, to: number) => void
}

// A workspace is identified by a `wid`, NOT its path, so the same folder can be
// opened as several independent workspaces (issue #6). The first instance of a
// path uses the plain path as its wid (backward compatible with older sessions);
// further instances append `<ordinal>` — an invisible control char that
// can't appear in a real path. FS operations resolve the real folder via pathOf.
const WID_SEP = String.fromCharCode(1)
/** The folder this workspace's new terminals, chats and explorers start in: its
 * active root (the primary one unless another root was picked). */
/** The active root right now, for a panel that starts a process in it and keeps it:
 * a live CLI or shell must not change folder because the workspace's root moved. */
export function activeRootNow(wid: string): string {
  const st = useSession.getState()
  return activeRootOf(pathOf(wid), st.sessions[wid]?.extraRoots, st.sessions[wid]?.activeRoot)
}

export function useActiveRoot(wid: string): string {
  return useSession((s) => activeRootOf(pathOf(wid), s.sessions[wid]?.extraRoots, s.sessions[wid]?.activeRoot))
}

export function pathOf(wid: string): string {
  const i = wid.indexOf(WID_SEP)
  return i < 0 ? wid : wid.slice(0, i)
}
function widOrdinal(wid: string): number {
  const i = wid.indexOf(WID_SEP)
  return i < 0 ? 1 : parseInt(wid.slice(i + 1), 10) || 1
}
// Pick a fresh wid for opening `path`: the plain path if free, else the next
// ordinal not already open.
function freshWid(path: string, open: string[]): string {
  if (!open.includes(path)) return path
  let n = 2
  while (open.includes(`${path}${WID_SEP}${n}`)) n++
  return `${path}${WID_SEP}${n}`
}

// The display name for a workspace: the custom name if set, else the folder name
// (with a `(2)`, `(3)`… suffix to disambiguate additional instances of a path).
export function workspaceName(wid: string, names: Record<string, string>): string {
  const custom = names[wid]?.trim()
  if (custom) return custom
  const dir = pathOf(wid)
  const base = dir.split('/').filter(Boolean).pop() || dir
  const ord = widOrdinal(wid)
  return ord > 1 ? `${base} (${ord})` : base
}

// Add `path` to a workspace's open tabs and make it active. Shared by openFile
// (the visible workspace) and openFileIn (a named one, used by agent tools).
function openTabIn(
  st: SessionState,
  ws: string | null,
  path: string
): Partial<SessionState> {
  if (!ws) return {}
  const s = st.sessions[ws] ?? emptySession()
  const openTabs = s.openTabs.includes(path) ? s.openTabs : [...s.openTabs, path]
  return { sessions: { ...st.sessions, [ws]: { ...s, openTabs, activePath: path } } }
}

// ---- closing a workspace ------------------------------------------------------
//
// Closing removes the workspace from riven: its panels, its layout and
// everything that belonged to it. The session tree is only one of the places
// that holds such things — schedules, teams, goal boards, browser tabs, language
// servers each keep their own — so whoever owns one registers here to be told.
// Without this they outlived the workspace: a closed workspace's schedule kept
// firing, failing, notifying, and writing the workspace back into
// sessions.json (see state/workspaceCleanup).
type ClosedListener = (wid: string, path: string, pathStillOpen: boolean) => void
const closedListeners = new Set<ClosedListener>()

export function onWorkspaceClosed(fn: ClosedListener): () => void {
  closedListeners.add(fn)
  return () => closedListeners.delete(fn)
}

/**
 * A workspace that is neither in the tree nor open — i.e. one that was closed.
 * Writing to it would recreate it: every late write (a schedule recording a
 * run, a pane saving its state as it unmounts) used to do exactly that.
 */
function isGone(st: { ready: boolean; sessions: Record<string, unknown>; openWorkspaces: string[] }, wid: string): boolean {
  return st.ready && !st.sessions[wid] && !st.openWorkspaces.includes(wid)
}

export const useSession = create<SessionState>((set) => ({
  ready: false,
  openWorkspaces: [],
  activeWorkspace: null,
  sessions: {},
  recents: [],
  names: {},
  colors: {},
  spaces: {},
  spaceOf: {},

  hydrate: (data) =>
    set(() => {
      const sessions: Record<string, Session> = {}
      for (const [path, s] of Object.entries(data.sessions ?? {})) {
        sessions[path] = {
          openTabs: s.openTabs ?? [],
          activePath: s.activePath ?? null,
          previewUrl: s.previewUrl ?? '',
          dockLayout: s.dockLayout ?? null,
          // Roots are read as stored; a file older than the schema is upgraded on load.
          extraRoots: s.extraRoots ?? [],
          activeRoot: s.activeRoot ?? null,
          // Preserve per-pane state (model / mode / session id / transcript / title /
          // avatar). Dropping it here wiped the tree on every launch: the first
          // layout-change save afterwards then persisted panes-less sessions to disk.
          panes: s.panes ?? {},
          groups: s.groups ?? [],
          runs: s.runs ?? [],
          goals: s.goals ?? [],
          // Same reason as panes: a key missing here is not just unread, it is
          // erased — state/jobs adopts what hydrate hands over and writes that
          // back, so a dropped schedule is gone from disk at the first save.
          jobs: s.jobs ?? []
        }
      }
      return {
        ready: true,
        openWorkspaces: data.openWorkspaces ?? [],
        activeWorkspace: data.activeWorkspace ?? null,
        sessions,
        recents: data.recents ?? [],
        names: data.names ?? {},
        colors: data.colors ?? {},
        spaces: data.spaces ?? {},
        spaceOf: data.spaceOf ?? {}
      }
    }),

  openWorkspace: (path, forceNew = false) =>
    set((st) => {
      const recents = [path, ...st.recents.filter((r) => r !== path)].slice(0, 8)
      // Default: focus an existing instance of this path. forceNew always adds a
      // fresh, independent instance (its own tabs / terminals / layout).
      if (!forceNew) {
        const existing = st.openWorkspaces.find((w) => pathOf(w) === path)
        if (existing) return { activeWorkspace: existing, recents }
      }
      const wid = freshWid(path, st.openWorkspaces)
      return {
        activeWorkspace: wid,
        openWorkspaces: [...st.openWorkspaces, wid],
        sessions: st.sessions[wid] ? st.sessions : { ...st.sessions, [wid]: emptySession() },
        recents
      }
    }),

  closeWorkspace: (wid) => {
    const closedTabs = useSession.getState().sessions[wid]?.openTabs ?? []
    set((st) => {
      const openWorkspaces = st.openWorkspaces.filter((w) => w !== wid)
      // Only drop the shared (path-keyed) baseline caches when NO other open
      // instance still points at the same folder, so closing one instance can't
      // wipe the other's diffs. Timeline entries are wid-keyed and always freed.
      const path = pathOf(wid)
      const pathStillOpen = openWorkspaces.some((w) => pathOf(w) === path)
      evictWorkspace(wid, path, !pathStillOpen)
      const sessions = { ...st.sessions }
      delete sessions[wid]
      const activeWorkspace =
        st.activeWorkspace === wid ? (openWorkspaces.at(-1) ?? null) : st.activeWorkspace
      // The name and colour were this workspace's, not the folder's: reopening
      // the folder later is a new workspace and starts plain.
      const names = { ...st.names }
      delete names[wid]
      const colors = { ...st.colors }
      delete colors[wid]
      return { openWorkspaces, sessions, activeWorkspace, names, colors }
    })
    const path = pathOf(wid)
    const pathStillOpen = useSession.getState().openWorkspaces.some((w) => pathOf(w) === path)
    for (const fn of closedListeners) {
      try {
        fn(wid, path, pathStillOpen)
      } catch (e) {
        console.error('[workspace] cleanup after close failed', e)
      }
    }
    // Dispose models for files that were open only in the just-closed workspace
    // (a sibling same-folder workspace still open keeps its shared model alive).
    const remaining = new Set(
      Object.values(useSession.getState().sessions).flatMap((s) => s.openTabs)
    )
    const orphans = closedTabs.filter((p) => !remaining.has(p))
    if (orphans.length) orphanModelDisposer?.(orphans)
  },

  setActiveWorkspace: (path) => set({ activeWorkspace: path }),

  reorderWorkspace: (from, to) =>
    set((st) => {
      const list = st.openWorkspaces
      if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return {}
      const next = [...list]
      const [moved] = next.splice(from, 1)
      next.splice(to, 0, moved)
      return { openWorkspaces: next }
    }),

  renameWorkspace: (path, name) =>
    set((st) => {
      const names = { ...st.names }
      const trimmed = name.trim()
      // Empty ⇒ clear the override so it falls back to the folder name.
      if (!trimmed) delete names[path]
      else names[path] = trimmed
      return { names }
    }),

  addRoot: (wid, path) =>
    set((st) => {
      const cur = st.sessions[wid] ?? emptySession()
      const extraRoots = withRoot(pathOf(wid), cur.extraRoots, path)
      return { sessions: { ...st.sessions, [wid]: { ...cur, extraRoots } } }
    }),
  removeRoot: (wid, path) =>
    set((st) => {
      const cur = st.sessions[wid] ?? emptySession()
      return {
        sessions: {
          ...st.sessions,
          [wid]: {
            ...cur,
            extraRoots: withoutRoot(cur.extraRoots, path),
            activeRoot: cur.activeRoot === path ? null : cur.activeRoot ?? null
          }
        }
      }
    }),
  setActiveRoot: (wid, path) =>
    set((st) => {
      const cur = st.sessions[wid] ?? emptySession()
      return { sessions: { ...st.sessions, [wid]: { ...cur, activeRoot: path } } }
    }),
  createSpaceFor: (wid) =>
    set((st) => {
      const id = `sp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
      // Unnamed until renamed: the sidebar shows the translated default for an empty name.
      return { spaces: { ...st.spaces, [id]: '' }, spaceOf: { ...st.spaceOf, [wid]: id } }
    }),
  moveToSpace: (wid, spaceId) =>
    set((st) => {
      const spaceOf = { ...st.spaceOf }
      if (spaceId) spaceOf[wid] = spaceId
      else delete spaceOf[wid]
      return { spaceOf }
    }),
  renameSpace: (spaceId, name) =>
    set((st) => ({ spaces: { ...st.spaces, [spaceId]: name.trim() || st.spaces[spaceId] } })),
  removeSpace: (spaceId) =>
    set((st) => {
      const spaces = { ...st.spaces }
      delete spaces[spaceId]
      const spaceOf = Object.fromEntries(Object.entries(st.spaceOf).filter(([, v]) => v !== spaceId))
      return { spaces, spaceOf }
    }),
  setWorkspaceColor: (wid, spec) =>
    set((st) => {
      const colors = { ...st.colors }
      if (spec) colors[wid] = spec
      else delete colors[wid] // null ⇒ back to the default accent
      return { colors }
    }),

  patch: (path, p) =>
    set((st) =>
      isGone(st, path)
        ? {}
        : { sessions: { ...st.sessions, [path]: { ...(st.sessions[path] ?? emptySession()), ...p } } }
    ),

  openFile: (path) =>
    set((st) => openTabIn(st, st.activeWorkspace, path)),

  // Open into a NAMED workspace. Agent-driven opens must land in the workspace of
  // the agent that asked, not in whatever the user happens to be looking at.
  openFileIn: (ws, path) => set((st) => openTabIn(st, ws, path)),

  closeTab: (path) =>
    set((st) => {
      const ws = st.activeWorkspace
      if (!ws) return {}
      const s = st.sessions[ws] ?? emptySession()
      const openTabs = s.openTabs.filter((t) => t !== path)
      const activePath = s.activePath === path ? (openTabs.at(-1) ?? null) : s.activePath
      return { sessions: { ...st.sessions, [ws]: { ...s, openTabs, activePath } } }
    }),

  reorderTabs: (from, to) =>
    set((st) => {
      const ws = st.activeWorkspace
      if (!ws) return {}
      const s = st.sessions[ws] ?? emptySession()
      if (from === to || from < 0 || to < 0 || from >= s.openTabs.length || to >= s.openTabs.length)
        return {}
      const openTabs = [...s.openTabs]
      const [moved] = openTabs.splice(from, 1)
      openTabs.splice(to, 0, moved)
      return { sessions: { ...st.sessions, [ws]: { ...s, openTabs } } }
    })
}))

// ---- persistence -----------------------------------------------------------

let saveTimer: ReturnType<typeof setTimeout> | null = null
const snapshot = (): {
  schema: number
  openWorkspaces: string[]
  activeWorkspace: string | null
  sessions: unknown
  recents: unknown
  names: unknown
  colors: unknown
  spaces: unknown
  spaceOf: unknown
} => {
  const st = useSession.getState()
  return {
    schema: SESSION_SCHEMA,
    openWorkspaces: st.openWorkspaces,
    activeWorkspace: st.activeWorkspace,
    sessions: st.sessions,
    recents: st.recents,
    names: st.names,
    colors: st.colors,
    spaces: st.spaces,
    spaceOf: st.spaceOf
  }
}
useSession.subscribe((st) => {
  if (!st.ready) return
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => window.api.sessions.save(snapshot()), 400)
})

// Force the current snapshot to disk NOW (blocking), cancelling the debounce.
// Used for structural dock changes (a panel opened/closed) so a close is durable
// immediately — otherwise quitting within the 400ms debounce loses it and the
// closed panel reappears on next launch.
export function flushSessionSaveSync(): void {
  if (!useSession.getState().ready) return
  if (saveTimer) {
    clearTimeout(saveTimer)
    saveTimer = null
  }
  try {
    window.api.sessions.saveSync(snapshot())
  } catch {
    /* best effort */
  }
}

// Flush the pending debounced save synchronously before the page tears down
// (renderer reload / window close). Without this, a change made in the last 400ms
// — e.g. closing a panel — is lost and reappears on restore. sendSync blocks until
// the file is written, so it survives even a hard reload.
window.addEventListener('beforeunload', () => {
  if (!useSession.getState().ready) return
  if (saveTimer) {
    clearTimeout(saveTimer)
    saveTimer = null
  }
  try {
    window.api.sessions.saveSync(snapshot())
  } catch {
    /* best effort on exit */
  }
})

// Keep the main process's file-mutation confinement list (workspace roots) in
// sync with what's open, so it can reject writes/deletes outside them.
let lastRoots = ''
useSession.subscribe((st) => {
  // Resolve wids to real folder paths (deduped) — the main-process confinement
  // list must contain paths, and several instances can share one folder.
  const roots = [
    ...new Set(st.openWorkspaces.flatMap((ws) => rootsOf(pathOf(ws), st.sessions[ws]?.extraRoots)))
  ]
  const key = roots.join('\n')
  if (key === lastRoots) return
  lastRoots = key
  void window.api.workspace.setRoots(roots)
})

// The chat's model and mode now come from the CLI's own settings, so a value saved
// by an earlier version (a stale 편집 자동승인 on every old pane) is dropped once.
const CLI_CHOICES_CLEARED = 'cliChoicesCleared:v1'
function clearSavedCliChoices(data: PersistShape): void {
  let done = false
  try {
    done = !!localStorage.getItem(CLI_CHOICES_CLEARED)
    if (!done) {
      for (const k of Object.keys(localStorage)) {
        if (k.startsWith('chatmode:') || k.startsWith('chatmodel:')) localStorage.removeItem(k)
      }
      localStorage.setItem(CLI_CHOICES_CLEARED, '1')
    }
  } catch {
    /* ignore: the values are simply kept */
  }
  if (done) return
  for (const s of Object.values(data.sessions ?? {})) {
    for (const p of Object.values(s.panes ?? {})) {
      delete p.model
      delete p.mode
    }
  }
}

/** Resolves to whether a sessions file was there and read (false: a fresh start). */
export async function loadPersistedSessions(): Promise<boolean> {
  const data = (await window.api.sessions.load()) as PersistShape | null
  if (data && typeof data === 'object') {
    clearSavedCliChoices(data)
    // Older files have no roots: each workspace keeps exactly its own folder. The
    // defaults are explicit now, and the file is written at schema 2 on the next save.
    for (const [wid, s] of Object.entries(data.sessions ?? {})) {
      data.sessions[wid] = upgradeSession(s, data.schema)
    }
  }
  useSession.getState().hydrate(data ?? { openWorkspaces: [], activeWorkspace: null, sessions: {} })
  return data !== null && typeof data === 'object'
}
