import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useSession, workspaceName, pathOf, loadPaneState } from '../state/session'
import { type PaneActivity } from '../state/workspaceStatus'
import { useAgents } from '../state/agents'
import { useRoster, rosterFor } from '../state/roster'
import { useUI } from '../state/ui'
import { useSettings } from '../state/settings'
import { getActiveApi, togglePanel } from '../dock/registry'
import {
  tintStyle,
  decodeAvatar,
  hueColor,
  hueText,
  encodeAvatar,
  avatarSpec,
  wsGlyphIcon,
  AVATAR_COLOR_COUNT,
  WS_GLYPH_COUNT
} from '../lib/avatar'
import { avatarUrl, parseRemote, repoLabel, type RepoRef } from '../lib/repo'
import { groupPanes, stripGroup } from '../lib/paneGroups'
import { groupWorkspaces } from '../lib/worktreeGroups'
import { envFilesIn } from '../lib/envFiles'
import { derivedParents, flattenTree } from '../lib/workspaceTree'
import { useWorktreeGroups, type WorktreeItem } from '../state/worktreeGroups'
import { activeRootOf, rootsOf } from '../lib/roots'
import { useAgentGroups, type AgentGroup } from '../state/agentGroups'
import { useT } from '../i18n'
import ScheduleMenu from './ScheduleMenu'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Plus, GitBranch, ChevronRight, ChevronDown, Users } from 'lucide-react'
import { StatusIcon, type StatusKind } from '@/components/ui/status-icon'

// The git worktree mark: an elbow (ㄴ) from a parent node to a child node, the way
// `git worktree` draws a checkout hanging off the main repository. Same 16px box as
// a repository tile, so a worktree's name sits in the parent's name column.
function WorktreeMark(): JSX.Element {
  return (
    <span className="ws-mark flex h-4 w-4 flex-none items-center justify-center text-[var(--fg-dim)]" aria-hidden>
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="3.5" cy="2.5" r="1.6" />
        <path d="M3.5 4.1V9.5a3 3 0 0 0 3 3h6" />
        <circle cx="13.5" cy="12.5" r="1.6" />
      </svg>
    </span>
  )
}

// Vertical workspace rail — cmux-style cards. Workspaces are the primary
// navigation unit (each is an agent/project context), so each card surfaces its
// live activity, path, and git state at a glance.
// Which parent rows have their children folded away (persisted, like the rail's roster).
const CHILD_COLLAPSED_KEY = 'wsChildrenCollapsed'
function childCollapsed(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(CHILD_COLLAPSED_KEY) ?? '[]') as string[])
  } catch {
    return new Set()
  }
}
function saveChildCollapsed(set: Set<string>): void {
  try {
    localStorage.setItem(CHILD_COLLAPSED_KEY, JSON.stringify([...set]))
  } catch {
    /* ignore */
  }
}

// A space's name, above its workspaces. Double-click to rename it in place.
function SpaceHead({ name, onRename }: { name: string; onRename: (name: string) => void }): JSX.Element {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(name)
  if (editing) {
    return (
      <input
        className="ws-space-input"
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          onRename(draft)
          setEditing(false)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
          if (e.key === 'Escape') setEditing(false)
        }}
      />
    )
  }
  return (
    <div
      className="ws-space-head"
      title="double-click to rename"
      onDoubleClick={() => {
        setDraft(name)
        setEditing(true)
      }}
    >
      {name}
    </div>
  )
}

// One folder of a workspace: its path, the git checkout it belongs to, and its branch.
// A root can be picked as the active one (where new panels start), given an agent,
// or taken off the workspace. The primary folder is the workspace's own and stays.
function RootBlock({
  path,
  gitPath,
  branch,
  isPrimary,
  active,
  onPick,
  onRemove
}: {
  path: string
  gitPath: string | null
  branch: string | null
  isPrimary: boolean
  active: boolean
  onPick: () => void
  onRemove: () => void
}): JSX.Element {
  const t = useT()
  const name = path.replace(/\/+$/, '').split('/').pop() || path
  // The root's own git state: its branch, and the repo whose picture it wears.
  const [git, setGit] = useState<{ branch: string | null; repo: RepoRef | null } | null>(null)
  const [avatarFailed, setAvatarFailed] = useState(false)
  useEffect(() => {
    let alive = true
    window.api.git
      .status(path)
      .then((st) => {
        if (alive) setGit(st.isRepo ? { branch: st.branch, repo: parseRemote(st.remote) } : null)
      })
      .catch(() => alive && setGit(null))
    return () => {
      alive = false
    }
  }, [path])
  const avatar = avatarUrl(git?.repo ?? null, 48)
  return (
    <div className={`ws-root-block${active ? ' on' : ''}`}>
      <div className="ws-root-head" title={path}>
        <span className="ws-root-tile" aria-hidden>
          {avatar && !avatarFailed ? (
            <img className="block h-full w-full object-cover" src={avatar} alt="" onError={() => setAvatarFailed(true)} />
          ) : (
            <GitBranch size={10} />
          )}
        </span>
        <button className="ws-root-pick" onClick={onPick}>
          <span className="ws-root-name">{git?.repo ? repoLabel(git.repo) : name}</span>
          <span className="ws-root-path">{shortenPath(path)}</span>
          <span className="ws-root-branch">
            {git?.branch ?? branch ?? (gitPath ? '' : 'detached')}
            {gitPath && <span className="ws-root-git">{t('ws.rootOf', { name: gitPath.split('/').pop() ?? gitPath })}</span>}
          </span>
        </button>
        {!isPrimary && (
          <button className="ws-root-remove" onClick={onRemove} aria-label="remove root">
            ×
          </button>
        )}
      </div>
    </div>
  )
}

// A checkout nobody has opened: its branch, dimmed. A click adds it as a root of
// the repo's open workspace, or opens it when none is open.
function ClosedWorktreeRow({
  path,
  branch,
  addAsRoot,
  onOpen
}: {
  path: string
  branch: string | null
  /** An open workspace of this repo exists: the click adds the checkout as its root. */
  addAsRoot: boolean
  onOpen: () => void
}): JSX.Element {
  const t = useT()
  return (
    <button className="ws-closed" title={`${path}${addAsRoot ? `  ·  ${t('ws.addRootHint')}` : ''}`} onClick={onOpen}>
      <span className="ws-closed-mark" aria-hidden>
        <GitBranch size={12} />
      </span>
      <span className="truncate">{branch ?? 'detached'}</span>
      <span className="ws-closed-hint">{addAsRoot ? t('ws.addRoot') : t('ws.openIt')}</span>
    </button>
  )
}

export default function WorkspaceTabs(): JSX.Element {
  const t = useT()
  const openWorkspaces = useSession((s) => s.openWorkspaces)
  const [collapsedParents, setCollapsedParents] = useState<Set<string>>(() => childCollapsed())
  const toggleChildren = (ws: string): void => {
    setCollapsedParents((prev) => {
      const next = new Set(prev)
      next.has(ws) ? next.delete(ws) : next.add(ws)
      saveChildCollapsed(next)
      return next
    })
  }
  const openWorkspace = useSession((s) => s.openWorkspace)
  const reorderWorkspace = useSession((s) => s.reorderWorkspace)
  const sessions = useSession((s) => s.sessions)
  const spacesMap = useSession((s) => s.spaces)
  const spaceOf = useSession((s) => s.spaceOf)
  const renameSpace = useSession((s) => s.renameSpace)
  // A workspace's space, if that space still exists. Spaces are a plain grouping: the
  // ungrouped workspaces come first, then each space's workspaces in space order.
  const spaceKeyOf = (ws: string): string | null => (spaceOf[ws] && spacesMap[spaceOf[ws]] !== undefined ? spaceOf[ws] : null)
  const ordered = [
    ...openWorkspaces.filter((w) => !spaceKeyOf(w)),
    ...Object.keys(spacesMap).flatMap((id) => openWorkspaces.filter((w) => spaceKeyOf(w) === id))
  ]
  const addRoot = useSession((s) => s.addRoot)
  const removeRoot = useSession((s) => s.removeRoot)
  const setActiveRoot = useSession((s) => s.setActiveRoot)
  const [railMenu, setRailMenu] = useState<{ x: number; y: number } | null>(null)
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const [overIndex, setOverIndex] = useState<number | null>(null)
  const mainOf = useWorktreeGroups((st) => st.mainOf)
  const trees = useWorktreeGroups((st) => st.trees)
  const loadMain = useWorktreeGroups((st) => st.load)
  const refreshTree = useWorktreeGroups((st) => st.refreshTree)
  useEffect(() => {
    for (const ws of openWorkspaces) {
      loadMain(pathOf(ws))
      for (const r of rootsOf(pathOf(ws), sessions[ws]?.extraRoots)) loadMain(r)
    }
  }, [openWorkspaces, sessions, loadMain])
  // Every repo's checkouts, polled: a worktree an agent just made shows up here
  // whether or not anyone opened it.
  const mains = [...new Set(Object.values(mainOf).filter((m): m is string => !!m))].join('\n')
  useEffect(() => {
    const list = mains ? mains.split('\n') : []
    const tick = (): void => list.forEach(refreshTree)
    tick()
    const timer = window.setInterval(tick, 5000)
    return () => window.clearInterval(timer)
  }, [mains, refreshTree])
  const groups = groupWorkspaces(openWorkspaces, mainOf, pathOf)
  // Parent = the open main checkout of the same repo, derived from git each render.
  const parents = derivedParents(openWorkspaces, mainOf, pathOf)
  // Worktrees follow the main workspace on their own: a checkout that appears after
  // the first look (an agent made it) becomes a root of that workspace; a root whose
  // checkout is gone is taken off. The first look only records what is there.
  const seenTrees = useRef<Record<string, Set<string>>>({})
  useEffect(() => {
    for (const g of groups) {
      if (g.key.startsWith('solo:')) continue
      const tree = trees[g.key]
      if (!tree) continue
      const paths = tree.map((t) => t.path)
      const seen = seenTrees.current[g.key]
      seenTrees.current[g.key] = new Set(paths)
      if (!seen) continue
      const mainWid = g.members.find((m) => pathOf(m) === g.key)
      if (!mainWid) continue
      for (const p of paths) if (!seen.has(p) && p !== g.key) addRoot(mainWid, p)
      const extra = useSession.getState().sessions[mainWid]?.extraRoots ?? []
      for (const r of extra) if (!paths.includes(r)) removeRoot(mainWid, r)
    }
    // groups is rebuilt each render; the inputs that change it are listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trees, mainOf, openWorkspaces])

  const pick = useCallback(async () => {
    const picked = await window.api.workspace.pickFolder()
    if (!picked) return
    // If the folder is already open, add another independent instance instead of
    // just refocusing — that's the obvious way to make a same-path workspace.
    const alreadyOpen = useSession.getState().openWorkspaces.some((w) => pathOf(w) === picked)
    openWorkspace(picked, alreadyOpen)
  }, [openWorkspace])

  const endDrag = (): void => {
    setDragIndex(null)
    setOverIndex(null)
  }
  const drop = (to: number): void => {
    if (dragIndex != null && dragIndex !== to) reorderWorkspace(dragIndex, to)
    endDrag()
  }

  return (
    <div
      className="ws-rail"
      onContextMenu={(e) => {
        // Only the rail's own empty space: a card handles its own menu and must
        // keep its rename/colour items.
        if ((e.target as HTMLElement).closest('[data-rail-row], .ws-sched-row')) return
        e.preventDefault()
        setRailMenu({ x: Math.min(e.clientX, window.innerWidth - 200), y: e.clientY })
      }}
    >
      {/* Above the workspaces, on its own line. It fits now because the row
          that used to be here — "패널 추가" — moved to the right-click menu on
          a workspace, which is what it acts on anyway. */}
      <nav className="rail-menu" aria-label={t('ws.title')}>
        <button className="rail-add" onClick={pick}>
          <Plus size={14} />
          <span>{t('ws.add')}</span>
        </button>
        <ScheduleMenu />
      </nav>
      <div className="rail-label">
        <span>{t('ws.title')}</span>
        {openWorkspaces.length > 0 && <span className="rail-count">{openWorkspaces.length}</span>}
      </div>

      <div className="ws-list">
        {ordered.flatMap((ws, k) => {
          const i = openWorkspaces.indexOf(ws)
          const sp = spaceKeyOf(ws)
          const head =
            sp && (k === 0 || spaceKeyOf(ordered[k - 1]) !== sp) ? (
              <SpaceHead
                key={`space:${sp}`}
                name={spacesMap[sp] || t('spaces.untitled')}
                onRename={(name) => renameSpace(sp, name)}
              />
            ) : null
          const primary = pathOf(ws)
          const session = sessions[ws]
          const roots = rootsOf(primary, session?.extraRoots)
          const active = activeRootOf(primary, session?.extraRoots, session?.activeRoot)
          return [head,
            <div key={ws} className="ws-container">
              <WorkspaceCard
                ws={ws}
                index={i}
                nested={false}
                childCount={0}
                childrenCollapsed={false}
                onToggleChildren={() => {}}
                dragging={dragIndex === i}
                dropTarget={overIndex === i && dragIndex != null && dragIndex !== i}
                onDragStart={() => setDragIndex(i)}
                onDragEnter={() => setOverIndex(i)}
                onDrop={() => drop(i)}
                onDragEnd={endDrag}
              />
              {/* The workspace is a group of folders. Each root shows its folder and its git
                  checkout; panels work inside a root. Checkouts are not listed here. */}
              <div className="ws-roots">
                {roots.map((root) => {
                  const main = mainOf[root] ?? null
                  const tree = main ? trees[main] : undefined
                  const branch = tree?.find((t) => t.path === root)?.branch ?? null
                  return (
                    <RootBlock
                      key={root}
                      path={root}
                      gitPath={main && main !== root ? main : null}
                      branch={branch}
                      isPrimary={root === primary}
                      active={root === active}
                      onPick={() => setActiveRoot(ws, root === active && root !== primary ? null : root)}
                      onRemove={() => removeRoot(ws, root)}
                    />
                  )
                })}
                <button
                  className="ws-root-add"
                  onClick={async () => {
                    const picked = await window.api.workspace.pickFolder()
                    if (picked) addRoot(ws, picked)
                  }}
                >
                  <Plus size={11} /> {t('ws.addFolder')}
                </button>
              </div>
            </div>,
          ]
        })}
        {openWorkspaces.length === 0 && <div className="ws-empty">{t('ws.empty')}</div>}
      </div>
      {railMenu &&
        createPortal(
          <div className="ctx-backdrop" onClick={() => setRailMenu(null)} onContextMenu={(e) => { e.preventDefault(); setRailMenu(null) }}>
            <div className="ctx-menu" style={{ left: railMenu.x, top: railMenu.y }} onClick={(e) => e.stopPropagation()}>
              <button
                className="ctx-item"
                disabled={!useSession.getState().activeWorkspace}
                onClick={() => {
                  setRailMenu(null)
                  useUI.getState().setQuickPanel(true)
                }}
              >
                {t('toolbar.addPanel')}
              </button>
              <button
                className="ctx-item"
                onClick={() => {
                  setRailMenu(null)
                  void pick()
                }}
              >
                {t('ws.openFolder')}
              </button>
            </div>
          </div>,
          document.body
        )}
    </div>
  )
}

const ACTIVITY_LABEL_KEY: Record<PaneActivity, string> = {
  attn: 'ws.activity.attn',
  busy: 'ws.activity.busy',
  idle: 'ws.activity.idle'
}

function shortenPath(p: string): string {
  return p.replace(/^\/(?:Users|home)\/[^/]+/, '~')
}

// Agent status indicator, matching native's rail (StatusIndicator):
//   idle → static dot · busy → radar-pulse rings · waiting → breathing dot ·
//   done → a checkmark that draws itself.
type DotActivity = 'idle' | 'busy' | 'waiting' | 'done'
function StatusDot({
  activity,
  color,
  title
}: {
  activity: DotActivity
  color?: string
  title?: string
}): JSX.Element {
  if (activity === 'done') {
    return (
      <span className="ws-stat done" title={title} aria-hidden>
        <svg viewBox="0 0 12 12">
          <path className="ws-check-path" d="M2.6 6.3 L5 8.7 L9.4 3.3" />
        </svg>
      </span>
    )
  }
  return (
    <span
      className={`ws-stat ${activity}`}
      title={title}
      // The colour drives the dot AND the busy radar rings (CSS reads --dot), so a
      // workspace's pulse matches the colour the user picked for it.
      style={color ? ({ '--dot': color } as React.CSSProperties) : undefined}
      aria-hidden
    >
      {activity === 'busy' && (
        <>
          <i className="ws-ring" />
          <i className="ws-ring d2" />
        </>
      )}
      <i className="ws-core" />
    </span>
  )
}

// Stable per-workspace identity color (like native cardColors) so cards are
// distinguishable at a glance. Derived from the path so it's consistent.
function colorFor(ws: string, override?: string): string {
  // A user-picked colour (avatar palette index) always wins; otherwise fall back to
  // the stable hash colour so untouched workspaces stay distinguishable.
  const d = decodeAvatar(override)
  if (d) return hueColor(d.color)
  let h = 0
  for (let i = 0; i < ws.length; i++) h = (h * 31 + ws.charCodeAt(i)) | 0
  return `hsl(${Math.abs(h) % 360} 62% 62%)`
}

const NO_GROUPS: AgentGroup[] = []

interface GitState {
  branch: string | null
  dirty: number
  /** Where this checkout came from, for the owner's picture and its name. */
  repo: RepoRef | null
}

// The card's surface, from its state. The active card wins over a drop mark (it
// sets every border colour and its own shadow), as it did when both were rules of
// equal weight with the active one last.
const CARD_BASE =
  'relative mb-0.5 flex cursor-pointer flex-col gap-0.5 rounded-[var(--radius-md)] border px-2 pt-[5px] pb-1.5 transition-[background,border-color] duration-[var(--dur-fast)] ease-[ease]'
export function cardSurface(state: { active: boolean; dragging: boolean; dropTarget: boolean }): string {
  // The open workspace is the one "current state" in the rail, so it takes the
  // accent wash and edge (the design's rule for selection), not a grey that the
  // tray behind it can match.
  const surface = state.active
    ? 'border-[var(--accent-border)] bg-[var(--accent-muted)] [box-shadow:var(--lift)]'
    : `border-transparent hover:bg-[var(--hover)]${
        state.dropTarget ? ' border-t-[var(--accent)] [box-shadow:inset_0_2px_0_-1px_var(--accent)]' : ''
      }`
  return `${CARD_BASE}${state.dragging ? ' opacity-40' : ''} ${surface}`
}

interface CardProps {
  ws: string
  index: number
  // A linked worktree: no repository tile of its own (its glyph sits in the gutter).
  nested?: boolean
  // Linked worktrees listed under this card: a count pill on the name row folds them.
  childCount: number
  childrenCollapsed: boolean
  onToggleChildren: () => void
  dragging: boolean
  dropTarget: boolean
  onDragStart: () => void
  onDragEnter: () => void
  onDrop: () => void
  onDragEnd: () => void
}

function WorkspaceCard({
  ws,
  index,
  nested,
  childCount,
  childrenCollapsed,
  onToggleChildren,
  dragging,
  dropTarget,
  onDragStart,
  onDragEnter,
  onDrop,
  onDragEnd
}: CardProps): JSX.Element {
  const t = useT()
  const activeWorkspace = useSession((s) => s.activeWorkspace)
  const setActiveWorkspace = useSession((s) => s.setActiveWorkspace)
  const closeWorkspace = useSession((s) => s.closeWorkspace)
  const renameWorkspace = useSession((s) => s.renameWorkspace)
  const spacesMap = useSession((s) => s.spaces)
  const spaceOf = useSession((s) => s.spaceOf)
  const createSpaceFor = useSession((s) => s.createSpaceFor)
  const moveToSpace = useSession((s) => s.moveToSpace)
  const setWorkspaceColor = useSession((s) => s.setWorkspaceColor)
  const wsColor = useSession((s) => s.colors[ws])
  const claudeProfiles = useSettings((s) => s.settings.claudeProfiles)
  const profileByWorkspace = useSettings((s) => s.settings.claudeProfileByWorkspace)
  const setSettings = useSettings((s) => s.set)
  const name = useSession((s) => workspaceName(ws, s.names))
  const active = ws === activeWorkspace
  const openWorkspace = useSession((s) => s.openWorkspace)
  const metaHeld = useUI((s) => s.metaHeld)
  // Re-read the (non-reactive) roster whenever it changes. `rev` covers the
  // layout-derived half, `version` the live chat controllers.
  useAgents((s) => s.version)
  useRoster((s) => s.rev)
  useRoster((s) => s.live)
  // Every agent pane this workspace HAS — including terminals running a CLI
  // agent, and including panes whose workspace is currently unmounted.
  const agents = rosterFor(ws)
  // Panes created as a team are listed as one — see lib/paneGroups.
  const wsGroups = useAgentGroups((st) => st.byWorkspace[ws]) ?? NO_GROUPS
  const grouped = groupPanes(agents, wsGroups)
  // Roll the card's activity up from the SAME source as the roster below it. It
  // used to come from workspaceStatus, which only mounted panels write to, so an
  // unmounted workspace went dark while its agents were still working.
  const activity: PaneActivity = agents.some((a) => a.attention)
    ? 'attn'
    : agents.some((a) => a.busy)
      ? 'busy'
      : 'idle'
  // The card dot also reflects a just-finished agent: busy > waiting(attn) > done.
  const cardActivity: DotActivity =
    activity === 'busy'
      ? 'busy'
      : activity === 'attn'
        ? 'waiting'
        : agents.some((a) => a.done)
          ? 'done'
          : 'idle'
  // The one status a card shows, in the shared StatusIcon vocabulary.
  const cardStatus: StatusKind = cardActivity === 'waiting' ? 'attn' : cardActivity
  const [git, setGit] = useState<GitState | null>(null)
  // An avatar that will not load (private org, offline, a host without one)
  // falls back to the colour dot rather than leaving a hole in the row.
  const [avatarFailed, setAvatarFailed] = useState(false)
  const avatar = avatarUrl(git?.repo ?? null, 48)
  // Colour and glyph both come from the same encoded override, so the pair the
  // user picks is what the card wears; without one they are hashed from the path.
  const spec = avatarSpec(ws, wsColor)
  const WsGlyph = wsGlyphIcon(spec.glyph)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(name)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  // Env files at this workspace's root, listed when the menu opens. Only the
  // names and paths are read; the values are never loaded.
  const [envFiles, setEnvFiles] = useState<{ name: string; path: string }[]>([])
  const menuOpen = menu !== null
  useEffect(() => {
    if (!menuOpen) return
    let alive = true
    window.api.workspace
      .readDir(pathOf(ws))
      .then((entries) => alive && setEnvFiles(envFilesIn(entries)))
      .catch(() => alive && setEnvFiles([]))
    return () => {
      alive = false
    }
  }, [menuOpen, ws])

  const beginRename = (): void => {
    setDraft(name)
    setEditing(true)
  }
  const commitRename = (): void => {
    setEditing(false)
    renameWorkspace(ws, draft)
  }

  const openMenu = (e: React.MouseEvent): void => {
    e.preventDefault()
    setMenu({ x: Math.min(e.clientX, window.innerWidth - 200), y: Math.min(e.clientY, window.innerHeight - 100) })
  }

  // Scroll the active workspace card into view when it becomes active.
  useEffect(() => {
    if (active) cardRef.current?.scrollIntoView({ block: 'nearest' })
  }, [active])

  useEffect(() => {
    let alive = true
    window.api.git
      .status(pathOf(ws))
      .then((st) => {
        if (!alive) return
        setGit(
          st.isRepo
            ? { branch: st.branch, dirty: st.files.length, repo: parseRemote(st.remote) }
            : null
        )
      })
      .catch(() => alive && setGit(null))
    return () => {
      alive = false
    }
    // Refetch when this workspace becomes active (cheap, catches commits/switches).
  }, [ws, active])

  // One agent row, wherever it is listed — inside a group or on its own.
  const renderAgent = (a: (typeof agents)[number], inGroup?: string): JSX.Element => {
    // The agent's colour tints the whole row + colours the name text.
    const tint = tintStyle(a.title.split(' · ')[0] || a.title, loadPaneState(ws, a.id).avatar)
    const label = inGroup ? stripGroup(a.title, inGroup) : a.title
    return (
      <span
        key={a.id}
        className="ws-agent"
        title={a.title}
        style={tint ? { background: tint.background } : undefined}
        onClick={(e) => {
          e.stopPropagation()
          setActiveWorkspace(ws)
          // After the dock for this workspace is active, focus the agent pane.
          setTimeout(() => getActiveApi()?.getPanel(a.id)?.api.setActive(), 60)
        }}
      >
        <StatusDot activity={a.status} />
        <span
          className={`ws-agent-title${a.status === 'busy' ? ' shimmer' : ''}`}
          style={tint && a.status !== 'busy' ? { color: tint.color } : undefined}
        >
          {label}
        </span>
      </span>
    )
  }

  return (
    <div
      ref={cardRef}
      data-rail-row
      className={cardSurface({ active, dragging, dropTarget })}
      title={`${pathOf(ws)}  (⌘${index + 1})`}
      draggable={!editing}
      onClick={() => setActiveWorkspace(ws)}
      onContextMenu={openMenu}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move'
        onDragStart()
      }}
      onDragEnter={onDragEnter}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        onDrop()
      }}
      onDragEnd={onDragEnd}
    >
      {/* Same ring the finished chat panel wears — a completion you haven't
          acknowledged is visible from the rail, not just from inside the pane. */}
      <div className="flex items-center gap-[7px]">
        {/* Six checkouts of the same project differ by their repository, not by
            their folder name — riven, riven-next, riven-tamagotchi all read
            the same at a glance. The owner's avatar is the one thing that says
            which project a card belongs to without reading anything. */}
        {/* Always a tile, never sometimes a tile and sometimes a dot: half the
            cards showing a picture and half showing a 8px dot stopped the column
            reading as one list. A workspace with no repository to show gets its
            initials on its own colour, and the activity the dot used to carry
            lives in the corner pip either way. */}
        {/* A linked worktree has no repository image of its own: the git worktree
            mark takes the same 16px column, so its name lines up with the parent's. */}
        {nested ? (
          <WorktreeMark />
        ) : (
        <span
          className="relative block h-4 w-4 flex-none overflow-hidden rounded-[var(--radius-sm)] bg-[var(--bg-2)] [box-shadow:inset_0_0_0_1px_var(--hairline)]"
          title={t(ACTIVITY_LABEL_KEY[activity])}
        >
          {avatar && !avatarFailed ? (
            <img
              className="block h-full w-full object-cover"
              src={avatar}
              alt=""
              onError={() => setAvatarFailed(true)}
            />
          ) : (
            <span
              className="grid h-full w-full place-items-center [&_svg]:[stroke-width:2.25]"
              style={{
                // The tile and its glyph are the same hue: a saturated square
                // with black ink on it shouted louder than the repository
                // photos beside it. Muted surface, bright glyph — the same
                // pairing tintStyle uses everywhere else in the app.
                background: `color-mix(in srgb, ${hueColor(spec.color)} 24%, transparent)`,
                color: hueText(spec.color)
              }}
            >
              {/* 12 in a 16px tile: a repository photograph fills its tile edge
                  to edge, so an 11px glyph floating in the same square read as
                  the smaller of the two even though the boxes match. */}
              <WsGlyph size={12} />
            </span>
          )}
        </span>
        )}
        {editing ? (
          <input
            className="min-w-0 flex-[1_1_auto] rounded-[var(--radius-xs)] border border-[var(--accent-border)] bg-[var(--bg-3)] px-1 text-[length:var(--text-md)] font-[550] text-[var(--fg)] outline-none"
            value={draft}
            autoFocus
            spellCheck={false}
            placeholder={ws.split('/').pop()}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitRename()
              else if (e.key === 'Escape') setEditing(false)
            }}
          />
        ) : (
          <span
            className="min-w-0 flex-[1_1_auto] truncate text-[length:var(--text-md)] font-[550] text-[var(--fg)]"
            title={t('ws.renameHint')}
            onDoubleClick={(e) => {
              e.stopPropagation()
              beginRename()
            }}
          >
            {name}
          </span>
        )}
        <StatusIcon kind={cardStatus} />
        {childCount > 0 && (
          <button
            className="ws-children-pill"
            title={t('ws.worktreeCount', { n: childCount })}
            onClick={(e) => {
              e.stopPropagation()
              onToggleChildren()
            }}
          >
            {childrenCollapsed ? <ChevronRight size={9} /> : <ChevronDown size={9} />}
            {childCount}
          </button>
        )}
        {index < 9 && metaHeld && (
          <span className="flex-none animate-[pop-in_var(--dur-fast)_ease] text-[10px] tabular-nums text-[var(--fg-dim)]">
            ⌘{index + 1}
          </span>
        )}
      </div>
      {git && (
        // Indented to the name's column (the tile is 16px, the gap 7px), so the
        // branch reads as the name's detail, not as a second, unrelated line.
        <div className="flex items-center gap-1.5 pl-[23px] font-[family-name:var(--font-mono)] text-[length:var(--text-2xs)] text-[var(--fg-dim)]">
          <span className="flex min-w-0 items-center gap-1 truncate"><GitBranch size={11} className="flex-none" /> <span className="truncate">{git.branch ?? 'detached'}</span></span>
          {git.dirty > 0 && (
            <Badge variant="warning" className="px-1.5 text-[length:var(--text-2xs)] tabular-nums">
              ±{git.dirty}
            </Badge>
          )}
        </div>
      )}
      {agents.length > 0 && (
        <div className="mt-1 flex flex-col gap-0.5">
          {/* A team reads as a team. Flat, five members of one group sat among
              whatever else was open and the only thing explaining them — the
              group they were made as — lived inside the group panel. */}
          {grouped.groups.map((g) => (
            <div className="ws-agent-group" key={g.name}>
              <Button
                variant="ghost"
                className="h-auto justify-start gap-1.5 px-1 py-0.5 text-[length:var(--text-2xs)] text-[color:var(--fg-dim)] hover:text-[color:var(--fg)]"
                title={t('ws.openGroup', { group: g.name })}
                onClick={(e) => {
                  e.stopPropagation()
                  setActiveWorkspace(ws)
                  setTimeout(() => togglePanel('agentgroup', ws), 60)
                }}
              >
                <Users size={10} />
                <span className="ws-agent-groupname">{g.name}</span>
                <Badge className="px-1.5 text-[length:var(--text-2xs)] tabular-nums">{g.panes.length}</Badge>
              </Button>
              <div className="ws-agent-groupbody">{g.panes.map((p) => renderAgent(p, g.name))}</div>
            </div>
          ))}
          {grouped.loose.map((p) => renderAgent(p))}
        </div>
      )}
      {menu &&
        createPortal(
          // The menu is portalled to <body>, but React still bubbles its events
          // through the COMPONENT tree — up to this card's onClick. A click on the
          // backdrop meant to dismiss the menu therefore also switched to this
          // workspace. Dismissing must do nothing else.
          <div
            className="ctx-backdrop"
            onClick={(e) => {
              e.stopPropagation()
              setMenu(null)
            }}
            onContextMenu={(e) => {
              e.preventDefault()
              e.stopPropagation()
              setMenu(null)
            }}
          >
            <div className="ctx-menu" style={{ left: menu.x, top: menu.y }} onClick={(e) => e.stopPropagation()}>
              <button
                className="ctx-item"
                onClick={() => {
                  setMenu(null)
                  setActiveWorkspace(ws)
                  useUI.getState().setQuickPanel(true)
                }}
              >
                {t('toolbar.addPanel')}
              </button>
              <div className="ctx-sep" />
              <button
                className="ctx-item"
                onClick={() => {
                  setMenu(null)
                  beginRename()
                }}
              >
                {t('ws.rename')}
              </button>
              <button
                className="ctx-item"
                onClick={() => {
                  setMenu(null)
                  openWorkspace(pathOf(ws), true)
                }}
              >
                {t('ws.newInstance')}
              </button>
              <div className="ctx-sep" />
              <div className="context-label">{t('ws.envFiles')}</div>
              {envFiles.length === 0 && <div className="context-label">{t('ws.envNone')}</div>}
              {envFiles.map((f) => (
                <button
                  key={f.path}
                  className="ctx-item"
                  onClick={() => {
                    setMenu(null)
                    useSession.getState().openFileIn(ws, f.path)
                  }}
                >
                  {f.name}
                </button>
              ))}
              <div className="ctx-sep" />
              <div className="context-label">{t('spaces.title')}</div>
              {Object.entries(spacesMap).map(([id, name]) => (
                <button
                  key={id}
                  className={`ctx-item${spaceOf[ws] === id ? ' on' : ''}`}
                  onClick={() => {
                    moveToSpace(ws, id)
                    setMenu(null)
                  }}
                >
                  {name || t('spaces.untitled')}
                </button>
              ))}
              <button
                className="ctx-item"
                onClick={() => {
                  createSpaceFor(ws)
                  setMenu(null)
                }}
              >
                {t('spaces.new')}
              </button>
              {spaceOf[ws] && (
                <button
                  className="ctx-item"
                  onClick={() => {
                    moveToSpace(ws, null)
                    setMenu(null)
                  }}
                >
                  {t('spaces.out')}
                </button>
              )}
              <div className="ctx-sep" />
              <div className="context-label">{t('tab.color')}</div>
              <div className="tab-swatches">
                {Array.from({ length: AVATAR_COLOR_COUNT }, (_, c) => (
                  <button
                    key={c}
                    className="tab-swatch"
                    style={{ background: hueColor(c) }}
                    aria-label={`color ${c}`}
                    onClick={() => {
                      // Keep whichever glyph is on the card: picking a colour
                      // used to silently reset it to the first one.
                      setWorkspaceColor(ws, encodeAvatar(spec.glyph, c))
                      setMenu(null)
                    }}
                  />
                ))}
              </div>
              <div className="context-label">{t('ws.icon')}</div>
              <div className="ws-glyphs">
                {Array.from({ length: WS_GLYPH_COUNT }, (_, g) => {
                  const G = wsGlyphIcon(g)
                  return (
                    <button
                      key={g}
                      className={`ws-glyph${spec.glyph === g ? ' on' : ''}`}
                      aria-label={`icon ${g}`}
                      onClick={() => {
                        setWorkspaceColor(ws, encodeAvatar(g, spec.color))
                        setMenu(null)
                      }}
                    >
                      <G size={13} />
                    </button>
                  )
                })}
              </div>
              <button
                className="ctx-item"
                onClick={() => {
                  setWorkspaceColor(ws, null)
                  setMenu(null)
                }}
              >
                {t('ws.colorReset')}
              </button>
              {/* Only once there is more than one Claude account to choose between:
                  with a single account there is nothing to pick and the menu stays
                  as it was. */}
              {claudeProfiles.length > 1 && (
                <>
                  <div className="ctx-sep" />
                  <div className="context-label">{t('ws.claudeAccount')}</div>
                  <button
                    className={`ctx-item${!profileByWorkspace[ws] ? ' on' : ''}`}
                    onClick={() => {
                      const next = { ...profileByWorkspace }
                      delete next[ws]
                      setSettings({ claudeProfileByWorkspace: next })
                      setMenu(null)
                    }}
                  >
                    {t('ws.claudeAccountDefault')}
                  </button>
                  {claudeProfiles.map((p) => (
                    <button
                      key={p.id}
                      className={`ctx-item${profileByWorkspace[ws] === p.id ? ' on' : ''}`}
                      onClick={() => {
                        setSettings({
                          claudeProfileByWorkspace: { ...profileByWorkspace, [ws]: p.id }
                        })
                        setMenu(null)
                      }}
                    >
                      {p.label}
                    </button>
                  ))}
                </>
              )}
              <div className="ctx-sep" />
              <button
                className="ctx-item"
                onClick={() => {
                  setMenu(null)
                  closeWorkspace(ws)
                }}
              >
                {t('ws.close')}
              </button>
            </div>
          </div>,
          document.body
        )}
    </div>
  )
}
