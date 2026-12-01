import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useSession, workspaceName, pathOf, loadPaneState, rootsOfWid } from '../state/session'
import { type PaneActivity } from '../state/workspaceStatus'
import { useAgents } from '../state/agents'
import { useRoster, rosterFor } from '../state/roster'
import { useUI } from '../state/ui'
import { useSettings } from '../state/settings'
import { addRootPanel, getActiveApi, openLauncherIn, togglePanel } from '../dock/registry'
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
import { groupPanes, stripGroup } from '../lib/paneGroups'
import { avatarUrl, parseRemote, type RepoRef } from '../lib/repo'
import { lastTwo } from '../lib/rootLabel'
import { envFilesIn } from '../lib/envFiles'
import { useAgentGroups, type AgentGroup } from '../state/agentGroups'
import { useT } from '../i18n'
import ScheduleMenu from './ScheduleMenu'
import AddWorkspaceDialog from './AddWorkspaceDialog'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Plus, GitBranch, Users, SquareTerminal, MessageSquare, Folder, ChevronDown, ChevronRight } from 'lucide-react'
import { StatusIcon, type StatusKind } from '@/components/ui/status-icon'

// Vertical workspace rail — cmux-style cards. Workspaces are the primary
// navigation unit (each is an agent/project context), so each card surfaces its
// live activity, path, and git state at a glance.
// The picture of a repository: its owner's avatar, or a folder mark when there is none
// (not a repo, or the picture will not load), so the line keeps its place.
function RepoPic({ repo }: { repo: RepoRef | null }): JSX.Element {
  const [failed, setFailed] = useState(false)
  const url = avatarUrl(repo, 48)
  return (
    <span className="ws-root-pic" aria-hidden>
      {url && !failed ? <img src={url} alt="" onError={() => setFailed(true)} /> : <Folder size={10} />}
    </span>
  )
}

// One root folder: its name, and when it is a repo, its picture, branch and changes.
function RootRow({ ws, path }: { ws: string; path: string }): JSX.Element {
  const [git, setGit] = useState<{ branch: string | null; dirty: number; repo: RepoRef | null } | null>(null)
  useEffect(() => {
    let alive = true
    window.api.git
      .status(path)
      .then((st) => {
        if (alive) setGit(st.isRepo ? { branch: st.branch, dirty: st.files.length, repo: parseRemote(st.remote) } : null)
      })
      .catch(() => alive && setGit(null))
    return () => {
      alive = false
    }
  }, [path])
  return (
    <button
      className="ws-root"
      title={path}
      onClick={(e) => {
        // A root is a place to work in: the click opens an empty launcher set to
        // that folder, so the next panel lands there. It is an action, not a
        // selection, so the row does not stay highlighted afterwards.
        e.stopPropagation()
        openLauncherIn(ws, path)
      }}
    >
      <span className="ws-root-line">
        <RepoPic repo={git?.repo ?? null} />
        <span className="ws-root-text">{lastTwo(path)}</span>
      </span>
      {git && (
        <span className="ws-root-git">
          <GitBranch size={10} className="flex-none" />
          <span className="truncate">{git.branch ?? 'detached'}</span>
          {git.dirty > 0 && (
            <Badge variant="warning" className="px-1.5 text-[length:var(--text-2xs)] tabular-nums">
              ±{git.dirty}
            </Badge>
          )}
        </span>
      )}
    </button>
  )
}

// A grouped workspace's root folders, listed under its name while the count badge on
// the name row is open. Indented less than the chats, so they read as the card's own
// detail, not as one more agent.
function WorkspaceRoots({ ws, roots, open }: { ws: string; roots: string[]; open: boolean }): JSX.Element | null {
  if (roots.length <= 1 || !open) return null
  return (
    <div className="ws-roots">
      {roots.map((r) => (
        <RootRow key={r} ws={ws} path={r} />
      ))}
    </div>
  )
}

export default function WorkspaceTabs(): JSX.Element {
  const t = useT()
  const openWorkspaces = useSession((s) => s.openWorkspaces)
  const openWorkspace = useSession((s) => s.openWorkspace)
  const reorderWorkspace = useSession((s) => s.reorderWorkspace)
  const [railMenu, setRailMenu] = useState<{ x: number; y: number } | null>(null)
  const [addOpen, setAddOpen] = useState(false)
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const [overIndex, setOverIndex] = useState<number | null>(null)
  const sessions = useSession((s) => s.sessions)
  // The roster is read from the store on each render; subscribing to its live map
  // makes the summary follow agents as they start, work and stop.
  const live = useRoster((s) => s.live)
  const summary = useMemo(() => {
    let total = 0
    let working = 0
    let waiting = 0
    for (const ws of openWorkspaces) {
      for (const e of rosterFor(ws)) {
        if (e.kind !== 'chat' && e.kind !== 'terminal') continue
        total++
        if (e.status === 'busy') working++
        else if (e.status === 'waiting') waiting++
      }
    }
    return { total, working, waiting }
    // Recomputed when the roster or the open workspaces change (read above).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openWorkspaces, live])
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
        <button className="rail-add" onClick={() => setAddOpen(true)}>
          <Plus size={14} />
          <span>{t('ws.add')}</span>
        </button>
        <ScheduleMenu />
      </nav>
      <div className="rail-label">
        <span>{t('ws.title')}</span>
      </div>

      <div className="ws-list">
        {openWorkspaces.map((ws, i) => (
          <div key={ws} className="ws-container">
            <WorkspaceCard
              ws={ws}
              index={i}
              roots={rootsOfWid(ws, sessions)}
              dragging={dragIndex === i}
              dropTarget={overIndex === i && dragIndex != null && dragIndex !== i}
              onDragStart={() => setDragIndex(i)}
              onDragEnter={() => setOverIndex(i)}
              onDrop={() => drop(i)}
              onDragEnd={endDrag}
            />
          </div>
        ))}
        {openWorkspaces.length === 0 && <div className="ws-empty">{t('ws.empty')}</div>}
      </div>
      {summary.total > 0 && (
        // What is running across the open workspaces, read at a glance from the rail.
        <div className="ws-summary" aria-live="polite">
          <span>{t('ws.summaryAgents', { n: summary.total })}</span>
          {summary.working > 0 && <span className="ws-summary-working">{t('ws.summaryWorking', { n: summary.working })}</span>}
          {summary.waiting > 0 && <span className="ws-summary-waiting">{t('ws.summaryWaiting', { n: summary.waiting })}</span>}
        </div>
      )}
      <AddWorkspaceDialog open={addOpen} onClose={() => setAddOpen(false)} />
      {railMenu &&
        createPortal(
          <div className="ctx-backdrop" onClick={() => setRailMenu(null)} onContextMenu={(e) => { e.preventDefault(); setRailMenu(null) }}>
            <div className="ctx-menu" ref={fitInViewport} style={{ left: railMenu.x, top: railMenu.y }} onClick={(e) => e.stopPropagation()}>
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
                  setAddOpen(true)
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

// A context menu opened near the bottom edge moves up until its last item is on
// screen, and scrolls when it is taller than the window.
function fitInViewport(el: HTMLDivElement | null): void {
  if (!el) return
  el.style.maxHeight = `${window.innerHeight - 16}px`
  el.style.overflowY = 'auto'
  const r = el.getBoundingClientRect()
  if (r.bottom > window.innerHeight - 8) el.style.top = `${Math.max(8, window.innerHeight - 8 - r.height)}px`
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

// An open panel's kind, with its state carried by the glyph's colour and pulse.
// Replaces the bare dot, which said the state but not what the row was.
function AgentGlyph({ kind, activity }: { kind: string; activity: DotActivity }): JSX.Element {
  const Icon = kind === 'terminal' ? SquareTerminal : MessageSquare
  return (
    <span className={`ws-glyph ${activity}`} aria-hidden>
      <Icon size={12} />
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
  /** The workspace's root folders, shown in the card above its agents. */
  roots: string[]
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
  roots,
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
  const setWorkspaceColor = useSession((s) => s.setWorkspaceColor)
  const wsColor = useSession((s) => s.colors[ws])
  // The folders added to this workspace, besides its own: each can be taken off.
  // Selected as the stored array (a stable reference), filtered after: a selector that
  // builds a new array on every read makes zustand re-render forever.
  const storedRoots = useSession((s) => s.sessions[ws]?.extraRoots)
  const extraRoots = useMemo(() => (storedRoots ?? []).filter((p) => p !== pathOf(ws)), [storedRoots, ws])
  // A single-folder workspace is the folder: its repo's picture, branch and changes.
  // With several folders the icon is the workspace's own, and no git state shows.
  const single = roots.length <= 1
  // The count badge on the name row folds the root list under the name.
  const [rootsOpen, setRootsOpen] = useState(false)
  const [git, setGit] = useState<{ branch: string | null; dirty: number; repo: RepoRef | null } | null>(null)
  const [avatarFailed, setAvatarFailed] = useState(false)
  const avatar = single ? avatarUrl(git?.repo ?? null, 48) : null
  const claudeProfiles = useSettings((s) => s.settings.claudeProfiles)
  const profileByWorkspace = useSettings((s) => s.settings.claudeProfileByWorkspace)
  const setSettings = useSettings((s) => s.set)
  // A second open of the same folder is named "riven (2)" in the store. The card shows
  // the plain name: the number there would read as this workspace's roots.
  const names = useSession((s) => s.names)
  const name = workspaceName(ws, names).replace(names[ws]?.trim() ? /$^/ : / \(\d+\)$/, '')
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

  // Refetch when this workspace becomes active (cheap, catches commits/switches).
  useEffect(() => {
    let alive = true
    window.api.git
      .status(pathOf(ws))
      .then((st) => {
        if (!alive) return
        setGit(st.isRepo ? { branch: st.branch, dirty: st.files.length, repo: parseRemote(st.remote) } : null)
      })
      .catch(() => alive && setGit(null))
    return () => {
      alive = false
    }
  }, [ws, active])

  // One agent row, wherever it is listed — inside a group or on its own.
  const renderAgent = (a: (typeof agents)[number], inGroup?: string): JSX.Element => {
    // The agent's colour tints its name text; the row itself stays plain.
    const tint = tintStyle(a.title.split(' · ')[0] || a.title, loadPaneState(ws, a.id).avatar)
    const label = inGroup ? stripGroup(a.title, inGroup) : a.title
    return (
      <span
        key={a.id}
        className="ws-agent"
        title={a.title}
        style={tint ? { color: tint.color } : undefined}
        onClick={(e) => {
          e.stopPropagation()
          setActiveWorkspace(ws)
          // After the dock for this workspace is active, focus the agent pane.
          setTimeout(() => getActiveApi()?.getPanel(a.id)?.api.setActive(), 60)
        }}
      >
        <AgentGlyph kind={a.kind} activity={a.status} />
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
        {/* The workspace's own icon: its glyph and colour. The folders it groups say
            what the workspace is about; the icon does not come from them. */}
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
            className="min-w-0 flex-[0_1_auto] truncate text-[length:var(--text-md)] font-[550] text-[var(--fg)]"
            title={t('ws.renameHint')}
            onDoubleClick={(e) => {
              e.stopPropagation()
              beginRename()
            }}
          >
            {name}
          </span>
        )}
        {roots.length > 1 && (
          <button
            className="ws-roots-badge"
            aria-expanded={rootsOpen}
            title={t('ws.rootsCount', { n: roots.length })}
            onClick={(e) => {
              e.stopPropagation()
              setRootsOpen((o) => !o)
            }}
          >
            <Folder size={9} aria-hidden />
            {roots.length}
          </button>
        )}
        {/* The status and the shortcut hold the row's right edge, so the name and its
            count stay together on the left instead of floating apart. */}
        <span className="ml-auto flex flex-none items-center gap-1.5">
          <StatusIcon kind={cardStatus} />
          {index < 9 && metaHeld && (
            <span className="flex-none animate-[pop-in_var(--dur-fast)_ease] text-[10px] tabular-nums text-[var(--fg-dim)]">
              ⌘{index + 1}
            </span>
          )}
        </span>
      </div>
      {single && git && (
        // A single folder's branch, under its name, indented to the name's column.
        <div className="ws-branch-line" title={git.branch ?? 'detached'}>
          <GitBranch size={10} className="flex-none" />
          <span className="truncate">{git.branch ?? 'detached'}</span>
          {git.dirty > 0 && (
            <Badge variant="warning" className="px-1.5 text-[length:var(--text-2xs)] tabular-nums">
              ±{git.dirty}
            </Badge>
          )}
        </div>
      )}
      <WorkspaceRoots ws={ws} roots={roots} open={rootsOpen} />
      {agents.length > 0 && (
        // Chats sit just deeper than the roots: the list starts 6px in, and each row
        // puts its glyph 10px further, so the glyph lands 2px past a root's picture.
        <div className="mt-1 flex flex-col gap-0.5 pl-[6px]">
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
            <div className="ctx-menu" ref={fitInViewport} style={{ left: menu.x, top: menu.y }} onClick={(e) => e.stopPropagation()}>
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
              <button
                className="ctx-item"
                onClick={async () => {
                  setMenu(null)
                  const picked = await window.api.workspace.pickFolder()
                  if (picked) useSession.getState().addRoot(ws, picked)
                }}
              >
                {t('ws.addFolder')}
              </button>
              {extraRoots.map((r) => (
                <button
                  key={r}
                  className="ctx-item"
                  onClick={() => {
                    setMenu(null)
                    useSession.getState().removeRoot(ws, r)
                  }}
                >
                  {t('ws.removeRootNamed', { name: lastTwo(r) })}
                </button>
              ))}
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
