import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Select } from '@/components/ui/Controls'
import {
  Plus,
  X,
  Users,
  GitBranch,
  Eye,
  Trash2,
  UserPlus,
  ArrowLeft,
  Pencil,
  Check,
  Loader2,
  Circle,
  AlertCircle,
  Square,
  User,
  Target,
  TerminalSquare,
  Folder,
  Link2
} from 'lucide-react'
import { askChatTurn, useAgents, agentsForWorkspace, resolveAgent, interruptPane } from '../../state/agents'
import {
  useAgentGroups,
  type GroupMember,
  type AgentGroup
} from '../../state/agentGroups'
import { addChat,
  reopenChat, getActiveApi, getApiFor, setChatTitle, setChatAvatar, type SplitDir } from '../registry'
import { pathOf, rootsOfWid, loadPaneState, useSession } from '../../state/session'
import { usePipelineRuns, type RunStage } from '../../state/pipelineRuns'
import { useGroupLog, activeEdges } from '../../state/groupLog'
import { askAnyAgent, rosterEntry } from '../../state/askAgent'
import { rosterFor, useRoster, rootOfPane } from '../../state/roster'
import { useGoals, goalsFor, type Goal } from '../../state/goals'
import { modelForCli, type Cli } from '../../lib/models'
import { ModelSelect } from '../../components/ModelOptions'
import { claudeConfigDirFor } from '../../state/settings'
import { usePipelines, type PipelineDef } from '../../state/pipelines'
import { useT, type TFn } from '../../i18n'
import { promptInput } from '../../components/promptInput'
import {
  tintStyle,
  hueColor,
  encodeAvatar,
  avatarSpec,
  AVATAR_COLOR_COUNT,
  AVATAR_NONE
} from '../../lib/avatar'
import '../../styles/agent-group.css'
import { scrollWithin } from '../../lib/scrollWithin'
import { Button } from '@/components/ui/button'

// A member pane's tab title: "name · group" so the tab shows who it is and which
// team it belongs to.
const memberTitle = (name: string, group: string): string =>
  group.trim() ? `${name} · ${group.trim()}` : name

// Avatar chooser used in the group editor: click the current face to open a small
// popover of glyphs + colors. Picking either commits a "glyph.color" override.
function AvatarPicker({
  name,
  override,
  onPick
}: {
  name: string
  override?: string | null
  onPick: (spec: string) => void
}): JSX.Element {
  const [open, setOpen] = useState(false)
  const isNone = override === AVATAR_NONE
  const spec = avatarSpec(name, override)
  return (
    <div className="agp-avatarpick">
      <button
        type="button"
        className={`agp-avatarpick-btn${isNone ? ' none' : ''}`}
        style={isNone ? undefined : { background: hueColor(spec.color) }}
        onClick={() => setOpen((o) => !o)}
        title="색상 선택"
      />
      {open && (
        <div className="agp-avatarpop">
          <div className="agp-avatarpop-row">
            <button
              type="button"
              className={`agp-avatarpop-color none${isNone ? ' on' : ''}`}
              onClick={() => onPick(AVATAR_NONE)}
              aria-label="no color"
              title="색상 없음"
            />
            {Array.from({ length: AVATAR_COLOR_COUNT }, (_, c) => (
              <button
                key={c}
                type="button"
                className={`agp-avatarpop-color${!isNone && c === spec.color ? ' on' : ''}`}
                style={{ background: hueColor(c) }}
                onClick={() => onPick(encodeAvatar(spec.glyph, c))}
                aria-label={`color ${c}`}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  )
}


const MIN = 2
const MAX = 8
// Members stack vertically to the right of the lead, at most this many per column;
// overflow starts a new column further right.
const MAX_PER_COL = 3
const PIPE_TIMEOUT_MS = 300_000

// ---- draft (compose) shapes -------------------------------------------------

interface Draft {
  name: string
  persona: string
  // Which agent runs this member. A team is allowed to mix them — that is the
  // point of having more than one — so it is picked per member, not per group.
  cli: Cli
  model: string
  parent: number | null // index of another draft this one reports to
  agent: string // custom agent (.claude/agents) or '' for a plain chat
  root: string // the folder it works in, or '' for the workspace's own
}

// A folder's short name: what a chip can hold.
const folderName = (p: string): string => p.replace(/\/+$/, '').split('/').pop() || p

// An open agent pane that could join a group.
interface OpenPane {
  id: string
  title: string
  cli: string
  folder: string
  terminal: boolean
  busy: boolean
}

// Open agent panes to pick from: tick the ones to tie together and, when a lead
// is asked for, say which one leads. Nothing here spawns anything.
function PanePicker({
  panes,
  picked,
  lead,
  showFolder,
  onToggle,
  onLead
}: {
  panes: OpenPane[]
  picked: string[]
  lead?: string | null
  showFolder: boolean
  onToggle: (id: string) => void
  onLead?: (id: string) => void
}): JSX.Element {
  const t = useT()
  return (
    <div className="agp-picks">
      {panes.map((p) => {
        const on = picked.includes(p.id)
        return (
          <div className={`agp-pick${on ? ' on' : ''}`} key={p.id}>
            <button className="agp-pick-main" onClick={() => onToggle(p.id)} aria-pressed={on}>
              <span className="agp-pick-check" aria-hidden>
                {on && <Check size={11} />}
              </span>
              <span className="agp-pick-title">{p.title}</span>
              <span className="agp-pick-meta">
                {showFolder && (
                  <span className="agp-node-chip agp-folder" title={p.folder}>
                    <Folder size={9} /> {folderName(p.folder)}
                  </span>
                )}
                <span className="agp-node-chip">
                  {p.terminal && <TerminalSquare size={9} />} {p.cli}
                </span>
              </span>
            </button>
            {on && onLead && (
              <button
                className={`agp-pick-lead${lead === p.id ? ' on' : ''}`}
                onClick={() => onLead(p.id)}
                title={t('team.makeLead')}
              >
                {t('team.lead')}
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}

interface Stage {
  name: string
  cli: Cli
  model: string
  role: string
  agent: string // custom agent (.claude/agents) or ''
}

interface AgentDef {
  name: string
  description: string
  source: 'project' | 'user'
}

// ---- reporting tree ---------------------------------------------------------

interface TreeItem {
  name: string
  sub: string
  parent: number | null
  open: boolean
  busy: boolean
  chatKey?: string
  avatar?: string | null
  /** What it runs on, shown as its own chip rather than buried in `sub`. */
  model?: string
  cli?: Cli
  /** A CLI in a riven terminal rather than a native chat pane. */
  terminal?: boolean
  terminalCli?: string | null
  /** Somebody is waiting on this one right now — the edge into it is live. */
  flowIn?: boolean
  /** Waiting on the USER (a permission prompt), which is not the same as busy. */
  attention?: boolean
  /** Answered, and nobody has looked yet. */
  done?: boolean
  /** The folder it works in, shown when the workspace has several. */
  folder?: string | null
}

interface TreeNode extends TreeItem {
  idx: number
  isMain: boolean
  children: TreeNode[]
}

// Build a forest of reporting trees from a flat member list (parent = index).
// Roots are members with no parent (the main agent); cycles are broken defensively.
function buildForest(items: TreeItem[]): TreeNode[] {
  const children: Record<number, number[]> = {}
  const roots: number[] = []
  items.forEach((it, i) => {
    if (it.parent != null && it.parent !== i && items[it.parent]) {
      ;(children[it.parent] ??= []).push(i)
    } else {
      roots.push(i)
    }
  })
  const seen = new Set<number>()
  const make = (i: number): TreeNode => {
    seen.add(i)
    const it = items[i]
    return {
      ...it,
      idx: i,
      isMain: it.parent == null,
      children: (children[i] ?? []).filter((c) => !seen.has(c)).map(make)
    }
  }
  return roots.map(make)
}

// One org-chart node + its subtree. Closed members render faded with the reopen
// hint; open members focus their pane on click.
// One agent in the chart.
//
// The old card was a name, the word MAIN and a dot — which told you neither what
// the member runs on nor what it is doing, so a team of three read as three
// identical grey boxes. It now says, in order of what you actually look for:
// who it is (colour + name + whether it leads), what its job is, what model is
// behind it, and whether it is working right now.
// One agent in the chart.
//
// The old card was a name, the word MAIN and a dot — which told you neither what
// the member runs on nor what it is doing, so a team of three read as three
// identical grey boxes. It now says, in order of what you actually look for:
// who it is (colour + name + whether it leads), what its job is, what model is
// behind it, and whether it is working right now.
function OrgCard({ node, closedLabel, onPick }: {
  node: TreeNode
  closedLabel: string
  onPick: (n: TreeNode) => void
}): JSX.Element {
  const t = useT()
  const cls = `agp-node${node.isMain ? ' agp-main' : ''}${node.open ? '' : ' closed'}${
    node.busy ? ' busy' : ''
  }${node.attention ? ' attention' : ''}${node.done ? ' done' : ''}`
  // The agent's colour identifies it here and on its tab — the same face in
  // both. tintStyle only answers when the user has PICKED a colour, so the dot
  // falls back to the accent rather than staying a grey pebble on every card.
  const tint = tintStyle(node.name, node.avatar, 'var(--bg-2)')
  // What it is doing, in the order that matters: waiting on YOU beats working,
  // and a finished answer nobody has read yet beats plain idle.
  const state = !node.open
    ? closedLabel
    : node.attention
      ? t('team.needsYou')
      : node.busy
        ? t('team.busy')
        : node.done
          ? t('team.answered')
          : t('team.idle')
  return (
    <button className={cls} onClick={() => onPick(node)} title={node.sub}>
      <span className="agp-node-top">
        <span
          className="agp-node-face"
          style={{ background: tint ? tint.color : 'var(--accent)' }}
          aria-hidden
        />
        <span className="agp-node-name">{node.name || '?'}</span>
        {node.isMain && <span className="agp-node-badge">{t('team.lead')}</span>}
      </span>
      <span className="agp-node-sub">{node.sub}</span>
      <span className="agp-node-foot">
        {node.folder && (
          <span className="agp-node-chip agp-folder" title={node.folder}>
            <Folder size={9} /> {folderName(node.folder)}
          </span>
        )}
        {node.model && node.model !== 'default' && <span className="agp-node-chip">{node.model}</span>}
        {node.cli === 'codex' && <span className="agp-node-chip">codex</span>}
        {node.terminal && (
          <span className="agp-node-chip agp-node-term">
            <TerminalSquare size={9} /> {node.terminalCli ?? 'cli'}
          </span>
        )}
        <span
          className={`agp-node-state${node.busy ? ' busy' : ''}${node.attention ? ' attention' : ''}${
            node.done ? ' done' : ''
          }${node.open ? '' : ' closed'}`}
        >
          {state}
        </span>
      </span>
      {/* An indeterminate bar along the bottom edge while it works: a node in a
          flow should look like it is running, not merely be labelled as such. */}
      {node.busy && <span className="agp-node-run" aria-hidden />}
    </button>
  )
}

// The tree, drawn left to right: an agent, and everyone who reports to it
// stacked to its right off a single rail.
//
// It used to be a centred ul/li tree that grew sideways, so three members sat in
// a row of thin connectors in the middle of a half-screen of dots — and it
// looked nothing like the pipeline view, which is the other thing this panel
// draws. Flowing rightwards puts the hierarchy in reading order, keeps members
// in a vertical stack like the pipeline's stages, and the rail is drawn exactly
// (every card is the same height, so the joints land on the card centres).
function OrgBranch({ node, closedLabel, onPick }: {
  node: TreeNode
  closedLabel: string
  onPick: (n: TreeNode) => void
}): JSX.Element {
  const kidsRef = useRef<HTMLDivElement | null>(null)
  // The rail spans from the FIRST child's card centre to the LAST one's. It used
  // to be drawn per child, one segment each — which meant a child working while
  // its sibling idled drew half the rail as moving dashes and half as a solid
  // line, and the dash pattern restarted at every joint. The line read as broken
  // in two different ways. One element cannot break.
  const [railHeight, setRailHeight] = useState(0)
  // How far down the rail work is travelling: to the joint of the LOWEST child
  // being asked something. Only that stretch moves — the whole rail moving made
  // one delegation look like the lead was feeding every member at once.
  const [flowHeight, setFlowHeight] = useState(0)
  const kidCount = node.children.length
  const lastFlowing = node.children.reduce((at, c, i) => (c.flowIn ? i : at), -1)
  useLayoutEffect(() => {
    const box = kidsRef.current
    if (!box) return
    const kidsOf = (): HTMLElement[] =>
      ([...box.children] as HTMLElement[]).filter((el) => el.classList.contains('agp-tree-kid'))
    const measure = (): void => {
      // The joint into a child sits CARD_MID below where that child starts,
      // whatever its subtree does underneath — so the distance between the first
      // and last joints is simply the last child's offset.
      const kids = kidsOf()
      setRailHeight(kids.length > 1 ? kids[kids.length - 1].offsetTop : 0)
      setFlowHeight(lastFlowing > 0 ? (kids[lastFlowing]?.offsetTop ?? 0) : 0)
    }
    measure()
    // Cards change height when the panel narrows and their text wraps.
    const ro = new ResizeObserver(measure)
    ro.observe(box)
    for (const kid of kidsOf()) ro.observe(kid)
    return () => ro.disconnect()
  }, [kidCount, lastFlowing])
  const flowing = lastFlowing >= 0
  return (
    <div className={`agp-tree-row${flowing ? ' flow' : ''}`}>
      <div className="agp-tree-self">
        <OrgCard node={node} closedLabel={closedLabel} onPick={onPick} />
      </div>
      {kidCount > 0 && (
        <div className={`agp-tree-kids${flowing ? ' flow' : ''}`} ref={kidsRef}>
          {railHeight > 0 && <span className="agp-tree-rail" style={{ height: railHeight }} />}
          {flowHeight > 0 && <span className="agp-tree-rail agp-tree-rail-flow" style={{ height: flowHeight }} />}
          {node.children.map((c) => (
            <div className={`agp-tree-kid${c.flowIn ? ' flow' : ''}`} key={c.idx}>
              <OrgBranch node={c} closedLabel={closedLabel} onPick={onPick} />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function OrgChart({
  roots,
  emptyLabel,
  closedLabel,
  onPick
}: {
  roots: TreeNode[]
  emptyLabel: string
  closedLabel: string
  onPick: (n: TreeNode) => void
}): JSX.Element {
  if (roots.length === 0) return <div className="agp-chart-empty">{emptyLabel}</div>
  return (
    <div className="agp-tree">
      {roots.map((r) => (
        <OrgBranch key={r.idx} node={r} closedLabel={closedLabel} onPick={onPick} />
      ))}
    </div>
  )
}

// A spawned teammate's role block. Sent as its SYSTEM prompt at spawn (not as a
// chat turn), so it stays in character and knows who it reports to without
// spending a request or polluting the visible conversation.
function priming(
  name: string,
  persona: string,
  group: string,
  parentName: string | null,
  t: TFn,
  folder?: string | null
): string {
  const lines: string[] = []
  lines.push(`[${t('agentGroup.name')}] ${name.trim()}`)
  lines.push(`[${t('agentGroup.role')}] ${persona.trim() || t('team.noPersona')}`)
  if (folder) lines.push(`[${t('team.folder')}] ${folder}`)
  if (group.trim()) lines.push(`[${t('agentGroup.groupName')}] ${group.trim()}`)
  // Make the pane's position explicit so it actually knows it's the lead vs a
  // member (before it just got a name and often didn't realise its role).
  if (parentName) {
    lines.push(`[${t('agentGroup.reportsTo')}] ${parentName}`)
    lines.push(t('agentGroup.memberIdentity', { name: name.trim(), parent: parentName }))
  } else {
    lines.push(t('agentGroup.leadIdentity', { name: name.trim() }))
  }
  return `${lines.join('\n')}\n${t('agentGroup.primeSuffix')}`
}

// Dockable Agent Group panel - riven's orchestration surface. A tab strip holds a
// "새 그룹" (compose) tab plus one tab per open group. The compose tab toggles
// between a normal group (a grid of member cards + org preview) and a serial
// pipeline; a group tab draws that group's reporting tree.
export default function AgentGroupPanel({ workspace }: { workspace: string }): JSX.Element {
  const t = useT()
  // The account this workspace's agents run under decides which models exist.
  const cfgDir = claudeConfigDirFor(workspace)
  useAgents((s) => s.version) // re-render when the live roster changes
  // …and when panes open or close, which is what "closed" on a card is about.
  useRoster((s) => s.rev)
  // This team's own dock. The one on screen is a different workspace's whenever
  // the user is looking elsewhere, and asking it for a member's pane said
  // "closed" for every member that was open all along.
  const dock = (): ReturnType<typeof getActiveApi> => getApiFor(workspace) ?? getActiveApi()
  const groups = useAgentGroups((s) => s.byWorkspace[workspace]) ?? []
  const {
    createGroup,
    addMember,
    removeMember,
    setMemberChatKey,
    updateMember,
    renameGroup,
    deleteGroup
  } = useAgentGroups((s) => s)
  const runs = usePipelineRuns((s) => s.runs).filter((r) => r.workspace === workspace)
  const {
    start: startRun,
    setStage: setRunStage,
    setCurrent: setRunCurrent,
    finish: finishRun,
    cancel: cancelRunStore,
    isCanceled: isRunCanceled,
    remove: removeRun
  } = usePipelineRuns((s) => s)
  const pipelines = usePipelines((s) => s.byWorkspace[workspace]) ?? []
  const goals = useGoals((s) => s.byWorkspace[workspace]) ?? []
  const {
    create: createPipeline,
    remove: removePipeline
  } = usePipelines((s) => s)

  // null = the "새 그룹" draft tab; otherwise the shown group's name.
  const [activeTab, setActiveTab] = useState<string | null>(null)
  const [mode, setMode] = useState<'bind' | 'group' | 'pipeline'>('bind')
  // The folders of this workspace. With several, a member can be given one.
  const sessions = useSession((s) => s.sessions)
  const roots = rootsOfWid(workspace, sessions)
  const multiRoot = roots.length > 1
  // Tying open panes together: which ones, who leads, and the group they join
  // when this is the group tab's "add an open agent".
  const [bindPicked, setBindPicked] = useState<string[]>([])
  const [bindLead, setBindLead] = useState<string | null>(null)
  const [bindIntro, setBindIntro] = useState(true)
  const [adopting, setAdopting] = useState(false)
  const shownGoal = activeTab?.startsWith('goal:')
    ? goals.find((g) => g.id === activeTab.slice('goal:'.length))
    : undefined
  const [previewing, setPreviewing] = useState(false)
  // Group-tab edit mode: edit member fields / rename the group after creation.
  const [editing, setEditing] = useState(false)

  // Closing this panel no longer stops the pipelines. It used to — the reasoning
  // was "there's no UI left to control it" — but a pipeline an AGENT started is
  // not this panel's to end: closing the tab (or having it evicted when the
  // workspace is unmounted) killed work nobody asked to stop, mid-stage. The run
  // keeps going, its stage panes are right there, and reopening this panel shows
  // it again with a Cancel button.

  // Custom agents (.claude/agents) available for members/stages to run as.
  const [agentDefs, setAgentDefs] = useState<AgentDef[]>([])
  useEffect(() => {
    let live = true
    // Guard: window.api.chat.agents may be absent if the preload is stale (dev
    // reload before the app fully restarts). Never let that crash the panel.
    const fn = window.api.chat.agents
    if (typeof fn === 'function') {
      fn(pathOf(workspace))
        .then((a) => live && setAgentDefs(a))
        .catch(() => live && setAgentDefs([]))
    }
    return () => {
      live = false
    }
  }, [workspace])

  // Heal a layout↔store desync after restart: the dock restores chat panes by id,
  // but a group's stored member.chatKey can point at an id that no longer exists
  // (so the org chart wrongly shows "closed" and loses control). If a member's
  // pane is gone but an OPEN chat pane carries its exact title, re-point to it.
  useEffect(() => {
    const api = dock()
    if (!api) return
    for (const g of groups) {
      const claimed = new Set(g.members.map((x) => x.chatKey))
      for (const m of g.members) {
        if (api.getPanel(m.chatKey)) continue
        const want = memberTitle(m.name, g.group)
        const match = api.panels.find(
          (p) => p.id.startsWith('chat-') && p.title === want && !claimed.has(p.id)
        )
        if (match) {
          claimed.add(match.id)
          setMemberChatKey(workspace, g.group, m.chatKey, match.id)
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups.length, workspace])

  // ---- normal-group draft ----
  const [groupName, setGroupName] = useState(() => t('team.nameDefault'))
  const [drafts, setDrafts] = useState<Draft[]>(() => [
    { name: t('team.mainDefault'), persona: '', cli: 'claude', model: 'default', parent: null, agent: '', root: '' },
    { name: t('team.memberDefault', { n: 1 }), persona: '', cli: 'claude', model: 'default', parent: 0, agent: '', root: '' },
    { name: t('team.memberDefault', { n: 2 }), persona: '', cli: 'claude', model: 'default', parent: 0, agent: '', root: '' }
  ])

  // ---- pipeline draft ----
  const [pipeName, setPipeName] = useState(() => t('pipe.nameDefault'))
  const [stages, setStages] = useState<Stage[]>(() => [
    { name: t('pipe.def.plan'), cli: 'claude', model: 'default', role: t('pipe.def.planRole'), agent: '' },
    { name: t('pipe.def.design'), cli: 'claude', model: 'default', role: t('pipe.def.designRole'), agent: '' },
    { name: t('pipe.def.build'), cli: 'claude', model: 'default', role: t('pipe.def.buildRole'), agent: '' },
    { name: t('pipe.def.qa'), cli: 'claude', model: 'default', role: t('pipe.def.qaRole'), agent: '' },
    { name: t('pipe.def.ship'), cli: 'claude', model: 'default', role: t('pipe.def.shipRole'), agent: '' }
  ])
  const [task, setTask] = useState('')
  const [running, setRunning] = useState(false)

  const isRunTab = !!activeTab && activeTab.startsWith('run:')
  const isPipeTab = !!activeTab && activeTab.startsWith('pipe:')
  const shown =
    activeTab && !isRunTab && !isPipeTab ? (groups.find((g) => g.group === activeTab) ?? null) : null
  const shownRun = isRunTab ? (runs.find((r) => `run:${r.id}` === activeTab) ?? null) : null
  const shownPipeline = isPipeTab
    ? (pipelines.find((p) => `pipe:${p.id}` === activeTab) ?? null)
    : null
  const onDraft = shown == null && shownRun == null && shownPipeline == null
  // The live run for the currently-shown saved pipeline (if it's running now).
  const pipelineRun = shownPipeline
    ? (runs.find((r) => r.pipelineId === shownPipeline.id && !r.done) ??
      runs.filter((r) => r.pipelineId === shownPipeline.id).slice(-1)[0] ??
      null)
    : null
  // Task text entered for the next run of the shown pipeline. Cleared when the
  // active tab changes so one pipeline's task doesn't bleed into another.
  const [runTask, setRunTask] = useState('')
  useEffect(() => {
    setRunTask('')
    setAdopting(false)
  }, [activeTab])
  // Uniform stage list for the pipeline view: live run stages when running, else
  // the saved plan (as pending). Avoids mapping over a union of array types.
  const shownPipelineStages: RunStage[] = shownPipeline
    ? pipelineRun
      ? pipelineRun.stages
      : shownPipeline.stages.map((s) => ({ ...s, status: 'pending' as const }))
    : []

  // live pane state for the org chart. The ROSTER, not the chat controllers: a
  // member can be a CLI running in a terminal, and those have no controller —
  // reading only the controllers showed every terminal member as closed.
  const roster = agentsForWorkspace(workspace)
  const paneRoster = rosterFor(workspace)
  // A live agent in the pane is proof enough on its own: a pane is only
  // registered while it is mounted.
  const isOpen = (chatKey: string): boolean =>
    !!dock()?.getPanel(chatKey) || roster.some((a) => a.id === chatKey)
  const isBusy = (chatKey: string): boolean =>
    roster.find((a) => a.id === chatKey)?.busy ?? paneRoster.find((e) => e.id === chatKey)?.busy ?? false
  const statusOf = (chatKey: string): string | undefined =>
    roster.find((a) => a.id === chatKey)?.status ?? paneRoster.find((e) => e.id === chatKey)?.status
  // The group's own timeline drives the live edges (see activeEdges): a member
  // being busy says it is working, this says WHO it is working for.
  const logEvents = useGroupLog((s) => s.byWorkspace[workspace])

  const subText = (persona: string, model: string, isMain: boolean): string => {
    const parts = [persona.trim(), model && model !== 'default' ? model : ''].filter(Boolean)
    return parts.length ? parts.join(' · ') : isMain ? t('team.main') : t('team.noPersona')
  }

  // A "run as custom agent" dropdown (.claude/agents). Always shown; when none are
  // defined it still appears with a hint so the option is discoverable.
  const agentSelectEl = (value: string, onChange: (v: string) => void): JSX.Element => (
    <div className="agp-card-row">
      <label className="agp-card-label">{t('team.agent')}</label>
      <Select className="ui-select" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{t('team.agentNone')}</option>
        {agentDefs.map((a) => (
          <option key={a.name} value={a.name}>
            {a.name}
          </option>
        ))}
        {agentDefs.length === 0 && (
          <option value="" disabled>
            {t('team.agentEmpty')}
          </option>
        )}
      </Select>
    </div>
  )

  // ---- draft card helpers ----
  const draftNames = drafts.map(
    (d, i) => d.name.trim() || (i === 0 ? t('team.mainDefault') : t('team.memberDefault', { n: i }))
  )
  const setDraft = (i: number, patch: Partial<Draft>): void =>
    setDrafts((ds) => ds.map((d, j) => (j === i ? { ...d, ...patch } : d)))
  const addDraft = (): void =>
    setDrafts((ds) =>
      ds.length < MAX
        ? [
            ...ds,
            { name: t('team.memberDefault', { n: ds.length }), persona: '', cli: 'claude' as Cli, model: 'default', parent: 0, agent: '', root: '' }
          ]
        : ds
    )
  const removeDraft = (i: number): void =>
    setDrafts((ds) => {
      if (ds.length <= MIN) return ds
      return ds
        .filter((_, j) => j !== i)
        .map((d) => ({
          ...d,
          parent:
            d.parent == null ? null : d.parent === i ? 0 : d.parent > i ? d.parent - 1 : d.parent
        }))
    })

  const resetDraft = (): void => {
    setGroupName(t('team.nameDefault'))
    setDrafts([
      { name: t('team.mainDefault'), persona: '', cli: 'claude', model: 'default', parent: null, agent: '', root: '' },
      { name: t('team.memberDefault', { n: 1 }), persona: '', cli: 'claude', model: 'default', parent: 0, agent: '', root: '' },
      { name: t('team.memberDefault', { n: 2 }), persona: '', cli: 'claude', model: 'default', parent: 0, agent: '', root: '' }
    ])
    setPreviewing(false)
  }

  // ---- create a normal group ----
  const doCreate = (): void => {
    const g = groupName.trim() || t('team.nameDefault')
    const created: string[] = []
    const columnTops: string[] = [] // the top (first) pane of each member column
    const members: GroupMember[] = drafts.map((d, i) => {
      const parentIdx = i === 0 ? null : (d.parent ?? 0)
      const parentName = parentIdx != null ? draftNames[parentIdx] : null
      // Layout: the lead is the leftmost single pane. Members stack vertically to
      // its right, MAX_PER_COL per column; the (MAX_PER_COL+1)th member starts a
      // new column further right. e.g. lead | m1 m4 | m2 m5 | m3 m6 (cols of 3).
      let dir: SplitDir = 'right'
      let ref: string | undefined
      if (i === 0) {
        ref = undefined // beside the agent-group panel (the active pane)
      } else {
        const p = i - 1 // 0-based position among members
        const row = p % MAX_PER_COL
        const col = Math.floor(p / MAX_PER_COL)
        if (row === 0) {
          // First pane of a column: split right off the lead (col 0) or off the
          // previous column's top pane (col > 0).
          dir = 'right'
          ref = col === 0 ? created[0] : columnTops[col - 1]
        } else {
          // Below the previous pane in the same column.
          dir = 'below'
          ref = created[created.length - 1]
        }
      }
      const chatKey = addChat(
        undefined, // no priming TURN — the role goes in the system prompt instead
        dir,
        d.model === 'default' ? undefined : d.model,
        ref,
        memberTitle(draftNames[i], g),
        true, // don't steal focus while the team is being spawned
        d.agent || undefined,
        priming(draftNames[i], d.persona, g, parentName, t, multiRoot ? d.root || roots[0] : null) || undefined,
        workspace,
        d.cli,
        d.root || undefined
      )
      created.push(chatKey)
      if (i > 0 && (i - 1) % MAX_PER_COL === 0) columnTops.push(chatKey)
      return {
        name: draftNames[i],
        persona: d.persona.trim() || null,
        cli: d.cli,
        model: d.model,
        parent: parentIdx,
        chatKey,
        agent: d.agent || null,
        root: d.root || null
      }
    })
    createGroup(workspace, g, members)
    resetDraft()
    setActiveTab(g)
  }

  // ---- save a pipeline definition (from the draft) ----
  const doCreatePipeline = (): void => {
    const valid = stages.filter((s) => s.name.trim())
    if (valid.length < MIN) return
    const id = createPipeline(
      workspace,
      pipeName.trim() || t('pipe.nameDefault'),
      valid.map((s) => ({ name: s.name.trim(), model: s.model, role: s.role, agent: s.agent }))
    )
    // reset the pipeline draft to defaults
    setPipeName(t('pipe.nameDefault'))
    setStages([
      { name: t('pipe.def.plan'), cli: 'claude', model: 'default', role: t('pipe.def.planRole'), agent: '' },
      { name: t('pipe.def.design'), cli: 'claude', model: 'default', role: t('pipe.def.designRole'), agent: '' },
      { name: t('pipe.def.build'), cli: 'claude', model: 'default', role: t('pipe.def.buildRole'), agent: '' },
      { name: t('pipe.def.qa'), cli: 'claude', model: 'default', role: t('pipe.def.qaRole'), agent: '' },
      { name: t('pipe.def.ship'), cli: 'claude', model: 'default', role: t('pipe.def.shipRole'), agent: '' }
    ])
    setTask('')
    setRunTask('')
    setActiveTab(`pipe:${id}`)
  }

  // ---- run a saved pipeline ----
  // Creates a live run (shown inline in the pipeline's tab) and threads each
  // stage's output into the next, flipping each stage pending → running → done.
  const runPipeline = async (def: PipelineDef, taskText: string): Promise<void> => {
    const valid = def.stages.filter((s) => s.name.trim())
    if (valid.length < MIN || !taskText.trim()) return
    const runId = startRun(
      workspace,
      def.id,
      def.name,
      taskText.trim(),
      valid.map((s) => ({ name: s.name.trim(), model: s.model, role: s.role, agent: s.agent }))
    )
    setRunning(true)
    try {
      let carry = taskText.trim()
      let ref: string | undefined
      for (let i = 0; i < valid.length; i++) {
        if (isRunCanceled(runId)) break // stopped by the user / panel closed
        const st = valid[i]
        setRunCurrent(runId, i)
        setRunStage(runId, i, { status: 'running' })
        const id = addChat(
          undefined,
          'right',
          st.model === 'default' ? undefined : st.model,
          ref,
          st.name.trim() || undefined,
          true,
          st.agent || undefined,
          undefined,
          undefined,
          st.cli
        )
        ref = id // next stage opens beside this one
        setRunStage(runId, i, { chatKey: id })
        await new Promise((r) => setTimeout(r, 400)) // let the pane register as an agent
        const target = resolveAgent(id)
        if (!target) {
          setRunStage(runId, i, { status: 'error' })
          continue
        }
        // The next stage is a FRESH agent — it needs the prior stage's result as
        // input. That handoff is the header shown in the stage's chat.
        const prompt = `${st.role.trim() ? st.role.trim() + '\n\n' : ''}${t('pipe.handoffHeader')}\n${carry}`
        carry = await askChatTurn(target, prompt, PIPE_TIMEOUT_MS, '(timeout)')
        if (isRunCanceled(runId)) break // canceled while this stage was running
        setRunStage(runId, i, { status: carry === '(timeout)' ? 'error' : 'done' })
      }
    } finally {
      if (!isRunCanceled(runId)) finishRun(runId)
      setRunning(false)
    }
  }

  // Stop a running pipeline: mark canceled (the loop breaks) and interrupt the
  // stage that's mid-turn so its CLI stops too.
  const cancelRun = (id: string): void => {
    const run = usePipelineRuns.getState().runs.find((r) => r.id === id)
    const cur = run && run.current >= 0 ? run.stages[run.current] : undefined
    if (cur?.chatKey) interruptPane(cur.chatKey)
    cancelRunStore(id)
  }

  const setStage = (i: number, patch: Partial<Stage>): void =>
    setStages((ss) => ss.map((s, j) => (j === i ? { ...s, ...patch } : s)))
  const addStage = (): void =>
    setStages((ss) => [...ss, { name: '', cli: 'claude', model: 'default', role: '', agent: '' }])
  const removeStage = (i: number): void =>
    setStages((ss) => (ss.length > MIN ? ss.filter((_, j) => j !== i) : ss))

  // ---- group-tab actions ----
  // The chatKey of an open member of this group — used to place a reopened/added
  // member right beside the existing team.
  const openMemberKey = (g: AgentGroup): string | undefined =>
    g.members.find((mm) => dock()?.getPanel(mm.chatKey))?.chatKey
  const onPickNode = (g: AgentGroup, node: TreeNode): void => {
    const m = g.members[node.idx]
    if (!m) return
    if (node.open) {
      dock()?.getPanel(m.chatKey)?.api.setActive()
      return
    }
    // Closed → reopen: spawn a fresh pane primed the same way, re-point the member.
    const parentName = m.parent != null ? (g.members[m.parent]?.name ?? null) : null
    // Reopen the member into its slot in the column layout (below its column
    // neighbour, or starting its column) so the team stays tidy.
    const i = node.idx
    let dir: SplitDir = 'right'
    let ref: string | undefined
    if (i === 0) {
      ref = undefined
    } else {
      const p = i - 1
      if (p % MAX_PER_COL === 0) {
        const col = Math.floor(p / MAX_PER_COL)
        const topIdx = col === 0 ? 0 : 1 + (col - 1) * MAX_PER_COL
        ref = g.members[topIdx]?.chatKey
      } else {
        dir = 'below'
        ref = g.members[i - 1]?.chatKey
      }
      if (!ref || !dock()?.getPanel(ref)) ref = openMemberKey(g)
    }
    // Its own conversation first: what a member did is the team's work, so the
    // pane comes back with its transcript and resumes the same session. Only a
    // member with nothing saved (never ran, or closed before this was kept)
    // gets a fresh pane.
    const back = reopenChat(m.chatKey, dir, ref, memberTitle(m.name, g.group), true, m.agent || undefined)
    if (back) return
    const newKey = addChat(
      undefined, // role goes in the system prompt, not a chat turn
      dir,
      m.model === 'default' ? undefined : m.model,
      ref,
      memberTitle(m.name, g.group),
      true,
      m.agent || undefined,
      priming(m.name, m.persona ?? '', g.group, parentName, t, multiRoot ? m.root || roots[0] : null) || undefined,
      workspace,
      m.cli,
      m.root || undefined
    )
    // Carry the member's avatar override to the new pane so its tab keeps the face.
    if (m.avatar) setChatAvatar(newKey, m.avatar)
    setMemberChatKey(workspace, g.group, m.chatKey, newKey)
  }

  // Put an agent that is ALREADY open into the group — including a CLI running
  // in a riven terminal, which could be delegated to but never belonged to a
  // team. Nothing is spawned: the pane keeps its conversation and just gains a
  // place in the org chart.
  // Open agent panes that belong to no group yet.
  const freePanes = (): OpenPane[] => {
    const taken = new Set(groups.flatMap((x) => x.members.map((m) => m.chatKey)))
    return rosterFor(workspace)
      .filter((e) => !taken.has(e.id) && (e.kind === 'chat' || e.agent))
      .map((e) => ({
        id: e.id,
        title: e.title,
        cli: e.kind === 'chat' ? (loadPaneState(workspace, e.id).cli === 'codex' ? 'codex' : 'claude') : (e.agent ?? 'cli'),
        folder: rootOfPane(e.id) ?? roots[0],
        terminal: e.kind === 'terminal',
        busy: e.busy
      }))
  }
  const memberOf = (p: OpenPane, parent: number | null): GroupMember => ({
    name: p.title.split(' · ')[0].slice(0, 24),
    persona: null,
    cli: p.cli === 'codex' ? 'codex' : 'claude',
    model: 'default',
    parent,
    chatKey: p.id,
    root: p.folder === roots[0] ? null : p.folder
  })
  const togglePick = (id: string): void =>
    setBindPicked((cur) => {
      const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]
      // The lead is always one of the picked; the first picked leads until told otherwise.
      setBindLead((l) => (l && next.includes(l) ? l : (next[0] ?? null)))
      return next
    })

  // Tie open panes into a group. Nothing is spawned: each pane keeps its
  // conversation and its folder, and gains a place in the org chart.
  const doBind = (): void => {
    const free = freePanes().filter((p) => bindPicked.includes(p.id))
    if (free.length < MIN) return
    const leadId = bindLead && free.some((p) => p.id === bindLead) ? bindLead : free[0].id
    const ordered = [...free.filter((p) => p.id === leadId), ...free.filter((p) => p.id !== leadId)]
    let g = groupName.trim() || t('team.nameDefault')
    // A second team with the default name must not replace the first.
    for (let n = 2; groups.some((x) => x.group === g); n++) g = `${groupName.trim() || t('team.nameDefault')} ${n}`
    const members = ordered.map((p, i) => memberOf(p, i === 0 ? null : 0))
    createGroup(workspace, g, members)
    if (bindIntro) {
      // The lead was not started as one, so it is told who its team is: once, as
      // a message, which is the only way to tell a conversation already under way.
      const list = members
        .slice(1)
        .map((m, i) => `- ${m.name} (${m.chatKey})${multiRoot ? `: ${ordered[i + 1].folder}` : ''}`)
        .join('\n')
      const msg = t('team.bindIntro', { group: g, list })
      const entry = rosterEntry(workspace, leadId)
      // The timeline says that it was told, not the whole briefing.
      useGroupLog.getState().add({ ws: workspace, group: g, kind: 'ask', from: 'user', text: t('team.bindLogged', { n: members.length - 1 }) })
      if (entry)
        void askAnyAgent(entry, msg, workspace, { timeoutText: t('team.noReply') }).then((reply) =>
          useGroupLog.getState().add({ ws: workspace, group: g, kind: 'reply', from: leadId, text: reply })
        )
    }
    setBindPicked([])
    setBindLead(null)
    resetDraft()
    setActiveTab(g)
  }

  // The group tab's "add an open agent": the same picker, into an existing group.
  const doAdoptIntoGroup = (g: AgentGroup): void => {
    const free = freePanes().filter((p) => bindPicked.includes(p.id))
    for (const p of free.slice(0, Math.max(0, MAX - g.members.length))) addMember(workspace, g.group, memberOf(p, 0))
    setBindPicked([])
    setAdopting(false)
  }

  // One member per folder of the workspace, under one lead.
  const fillPerRoot = (): void =>
    setDrafts([
      { name: t('team.mainDefault'), persona: '', cli: 'claude', model: 'default', parent: null, agent: '', root: '' },
      ...roots.slice(0, MAX - 1).map((r) => ({
        name: folderName(r),
        persona: t('team.ownsFolder', { folder: folderName(r) }),
        cli: 'claude' as Cli,
        model: 'default',
        parent: 0,
        agent: '',
        root: r
      }))
    ])

  const doAddToGroup = async (g: AgentGroup): Promise<void> => {
    const n = g.members.length
    const typed = await promptInput({
      title: t('team.mainName'),
      initial: t('team.memberDefault', { n })
    })
    const name = (typed || '').trim() || t('team.memberDefault', { n })
    const mainName = g.members[0]?.name ?? null
    // Place the new member in the next slot of the same column layout: below the
    // last member if its column has room, else start a new column to the right.
    const i = g.members.length // the new member's index
    const p = i - 1
    let dir: SplitDir = 'right'
    let ref: string | undefined
    if (p % MAX_PER_COL === 0) {
      const col = Math.floor(p / MAX_PER_COL)
      const topIdx = col === 0 ? 0 : 1 + (col - 1) * MAX_PER_COL
      ref = g.members[topIdx]?.chatKey
    } else {
      dir = 'below'
      ref = g.members[i - 1]?.chatKey
    }
    // If that neighbour pane was closed, fall back to any open member.
    if (!ref || !dock()?.getPanel(ref)) ref = openMemberKey(g)
    const chatKey = addChat(
      undefined, // role goes in the system prompt, not a chat turn
      dir,
      undefined,
      ref,
      memberTitle(name, g.group),
      true,
      undefined,
      priming(name, '', g.group, mainName, t) || undefined
    )
    addMember(workspace, g.group, { name, persona: null, model: 'default', parent: 0, chatKey })
  }

  const doDeleteGroup = (g: AgentGroup): void => {
    const ok = window.confirm(
      `${t('team.confirmDelete', { group: g.group })}\n\n${t('team.deleteDetail', {
        n: g.members.length
      })}`
    )
    if (!ok) return
    const api = dock()
    for (const m of g.members) {
      const p = api?.getPanel(m.chatKey)
      if (p && api) api.removePanel(p)
    }
    deleteGroup(workspace, g.group)
    setActiveTab(null)
  }

  // ---- edit an existing group ----
  const doRenameGroup = (g: AgentGroup, raw: string): void => {
    const nn = raw.trim()
    if (!nn || nn === g.group) return
    renameGroup(workspace, g.group, nn)
    // Re-title the member panes so their tabs track the new group name.
    for (const m of g.members) setChatTitle(m.chatKey, memberTitle(m.name, nn))
    setActiveTab(nn)
  }
  const doRenameMember = (g: AgentGroup, m: GroupMember, raw: string): void => {
    const nn = raw.trim()
    if (!nn || nn === m.name) return
    updateMember(workspace, g.group, m.chatKey, { name: nn })
    setChatTitle(m.chatKey, memberTitle(nn, g.group))
  }
  const doRemoveMember = (g: AgentGroup, m: GroupMember): void => {
    if (g.members.length <= MIN) return
    const api = dock()
    const p = api?.getPanel(m.chatKey)
    if (p && api) api.removePanel(p)
    removeMember(workspace, g.group, m.chatKey)
  }

  // ---- trees ----
  const draftTree = buildForest(
    drafts.map((d, i) => ({
      name: draftNames[i],
      sub: subText(d.persona, d.model, i === 0),
      parent: i === 0 ? null : (d.parent ?? 0),
      open: true,
      busy: false,
      folder: multiRoot ? d.root || roots[0] : null
    }))
  )
  const groupTree = (g: AgentGroup): TreeNode[] => {
    const live = activeEdges((logEvents ?? []).filter((e) => e.group === g.group))
    const flowingInto = new Set([...live].map((k) => k.split('>')[1]))
    return buildForest(
      g.members.map((m) => ({
        name: m.name,
        sub: (m.persona ?? '').trim(),
        parent: m.parent,
        open: isOpen(m.chatKey),
        busy: isBusy(m.chatKey),
        chatKey: m.chatKey,
        avatar: m.avatar,
        model: m.model,
        cli: m.cli,
        terminal: m.chatKey.startsWith('term-'),
        terminalCli: paneRoster.find((e) => e.id === m.chatKey)?.agent ?? null,
        flowIn: flowingInto.has(m.chatKey),
        folder: multiRoot ? m.root || roots[0] : null,
        attention: statusOf(m.chatKey) === 'waiting',
        done: statusOf(m.chatKey) === 'done'
      }))
    )
  }

  const showChart = !onDraft || (mode === 'group' && previewing)

  return (
    <div className="agent-group-panel">
      <div className="agp-head">
        <div className="agp-title">
          <Users size={14} /> {t('title.agentgroup')}
        </div>
        <div className="agp-hint">{t('team.hint')}</div>
      </div>

      {/* Tab strip: draft + one per open group */}
      <div className="agp-tabs" role="tablist">
        <button
          className={`agp-tab${onDraft ? ' on' : ''}`}
          onClick={() => {
            setActiveTab(null)
            setEditing(false)
          }}
        >
          {t('team.draft')}
        </button>
        {groups.map((g) => (
          <button
            key={g.group}
            className={`agp-tab${activeTab === g.group ? ' on' : ''}`}
            onClick={() => {
              setActiveTab(g.group)
              setEditing(false)
            }}
          >
            {g.group}
            <span className="agp-tab-count">{g.members.length}</span>
          </button>
        ))}
        {goals.map((g) => (
          <button
            key={g.id}
            className={`agp-tab agp-tab-goal${activeTab === `goal:${g.id}` ? ' on' : ''}${
              g.status === 'open' ? ' running' : ''
            }`}
            onClick={() => {
              setActiveTab(`goal:${g.id}`)
              setEditing(false)
            }}
            title={g.goal}
          >
            <Target size={12} />
            {g.goal.length > 18 ? g.goal.slice(0, 18) + '…' : g.goal}
            <span className="agp-tab-count">
              R{g.round} · {g.turns}턴
            </span>
          </button>
        ))}
        {pipelines.map((p) => {
          const active = runs.some((r) => r.pipelineId === p.id && !r.done)
          return (
            <button
              key={p.id}
              className={`agp-tab agp-tab-pipe${activeTab === `pipe:${p.id}` ? ' on' : ''}${
                active ? ' running' : ''
              }`}
              onClick={() => {
                setActiveTab(`pipe:${p.id}`)
                setEditing(false)
              }}
            >
              <GitBranch size={12} />
              {p.name}
              <span className="agp-tab-count">{p.stages.length}</span>
            </button>
          )
        })}
        {/* Only ad-hoc runs (no saved pipeline) get their own tab; a saved
            pipeline's run is shown inside that pipeline's tab. */}
        {runs
          .filter((r) => !r.pipelineId)
          .map((r) => {
            const doneCount = r.stages.filter((s) => s.status === 'done').length
            return (
              <button
                key={r.id}
                className={`agp-tab agp-tab-run${activeTab === `run:${r.id}` ? ' on' : ''}${
                  r.done ? '' : ' running'
                }`}
              onClick={() => {
                setActiveTab(`run:${r.id}`)
                setEditing(false)
              }}
            >
              <GitBranch size={12} />
              {r.name}
              <span className="agp-tab-count">
                {doneCount}/{r.stages.length}
              </span>
            </button>
          )
        })}
      </div>

      {/* ---- Draft tab ---- */}
      {onDraft && (
        <div className="agp-body">
          <div className="ui-seg agp-modeseg">
            <button
              className={`ui-seg-btn${mode === 'bind' ? ' on' : ''}`}
              onClick={() => {
                setMode('bind')
                setPreviewing(false)
              }}
            >
              {t('team.modeBind')}
            </button>
            <button
              className={`ui-seg-btn${mode === 'group' ? ' on' : ''}`}
              onClick={() => {
                setMode('group')
                setPreviewing(false)
              }}
            >
              {t('pipe.modeGroup')}
            </button>
            <button
              className={`ui-seg-btn${mode === 'pipeline' ? ' on' : ''}`}
              onClick={() => {
                setMode('pipeline')
                setPreviewing(false)
              }}
            >
              {t('pipe.modePipeline')}
            </button>
          </div>

          <div className="agp-modehint">
            {t(mode === 'bind' ? 'team.bindHint' : mode === 'group' ? 'team.newHint' : 'pipe.createHint')}
          </div>

          {/* Tie open panes together */}
          {mode === 'bind' &&
            (() => {
              const free = freePanes()
              const n = free.filter((p) => bindPicked.includes(p.id)).length
              return (
                <>
                  <div className="agp-namerow">
                    <label className="agp-namelabel">{t('team.name')}</label>
                    <input
                      className="ui-input"
                      value={groupName}
                      placeholder={t('team.nameDefault')}
                      onChange={(e) => setGroupName(e.target.value)}
                    />
                  </div>
                  {free.length === 0 ? (
                    <div className="agp-chart-empty">{t('team.noneToAdopt')}</div>
                  ) : (
                    <PanePicker
                      panes={free}
                      picked={bindPicked}
                      lead={bindLead}
                      showFolder={multiRoot}
                      onToggle={togglePick}
                      onLead={setBindLead}
                    />
                  )}
                  <label className="agp-check">
                    <input type="checkbox" checked={bindIntro} onChange={(e) => setBindIntro(e.target.checked)} />
                    {t('team.bindIntroOpt')}
                  </label>
                  <div className="agp-actions">
                    <Button variant="primary" className="flex-auto min-w-0" disabled={n < MIN} onClick={doBind}>
                      <Link2 size={13} /> {n < MIN ? t('team.bindNeed') : t('team.bindGo', { n })}
                    </Button>
                  </div>
                </>
              )
            })()}

          {/* Normal group */}
          {mode === 'group' && !previewing && (
            <>
              <div className="agp-namerow">
                <label className="agp-namelabel">{t('team.name')}</label>
                <input
                  className="ui-input"
                  value={groupName}
                  placeholder={t('team.nameDefault')}
                  onChange={(e) => setGroupName(e.target.value)}
                />
                {multiRoot && (
                  <Button className="agp-perroot" onClick={fillPerRoot} title={t('team.perRootTip')}>
                    <Folder size={13} /> {t('team.perRoot')}
                  </Button>
                )}
              </div>

              <div className="agp-grid">
                {drafts.map((d, i) => (
                  <div className={`agp-card${i === 0 ? ' agp-main' : ''}`} key={i}>
                    <div className="agp-card-head">
                      <span className="agp-card-badge">
                        {i === 0 ? t('team.main') : `#${i + 1}`}
                      </span>
                      {i > 0 && drafts.length > MIN && (
                        <button
                          className="agp-card-remove"
                          title={t('team.removeTip')}
                          onClick={() => removeDraft(i)}
                        >
                          <X size={12} />
                        </button>
                      )}
                    </div>
                    <input
                      className="ui-input"
                      value={d.name}
                      placeholder={i === 0 ? t('team.mainName') : t('team.memberName', { n: i })}
                      onChange={(e) => setDraft(i, { name: e.target.value })}
                    />
                    <input
                      className="ui-input"
                      value={d.persona}
                      placeholder={t('team.personaPlaceholder')}
                      onChange={(e) => setDraft(i, { persona: e.target.value })}
                    />
                    <div className="agp-card-row">
                      <label className="agp-card-label">{t('team.agentCli')}</label>
                      <Select
                        className="ui-select"
                        value={d.cli}
                        onChange={(e) => {
                          const cli = e.target.value as Cli
                          // A model belongs to one CLI, so switching drops a
                          // choice the other one has never heard of.
                          setDraft(i, { cli, model: modelForCli(d.model, cli) })
                        }}
                      >
                        <option value="claude">Claude</option>
                        <option value="codex">Codex</option>
                      </Select>
                    </div>
                    <div className="agp-card-row">
                      <label className="agp-card-label">{t('team.model')}</label>
                      <ModelSelect cli={d.cli} configDir={cfgDir} current={d.model} className="ui-select"
                        value={d.model}
                        onChange={(e) => setDraft(i, { model: e.target.value })} />
                    </div>
                    <div className="agp-card-row">
                      <label className="agp-card-label">{t('team.reportsTo')}</label>
                      {i === 0 ? (
                        <Select className="ui-select" disabled value="">
                          <option value="">{t('team.noParent')}</option>
                        </Select>
                      ) : (
                        <Select
                          className="ui-select"
                          value={d.parent ?? 0}
                          onChange={(e) => setDraft(i, { parent: Number(e.target.value) })}
                        >
                          {drafts.map((_, j) =>
                            j === i ? null : (
                              <option key={j} value={j}>
                                {draftNames[j]}
                              </option>
                            )
                          )}
                        </Select>
                      )}
                    </div>
                    {multiRoot && (
                      <div className="agp-card-row">
                        <label className="agp-card-label">{t('team.folder')}</label>
                        <Select
                          className="ui-select"
                          value={d.root}
                          onChange={(e) => setDraft(i, { root: e.target.value })}
                        >
                          {roots.map((r, k) => (
                            <option key={r} value={k === 0 ? '' : r}>
                              {folderName(r)}
                            </option>
                          ))}
                        </Select>
                      </div>
                    )}
                    {agentSelectEl(d.agent, (v) => setDraft(i, { agent: v }))}
                  </div>
                ))}

                {drafts.length < MAX && (
                  <button className="agp-addcard" onClick={addDraft}>
                    <Plus size={14} /> {t('team.add')}
                  </button>
                )}
              </div>
            </>
          )}

          {/* Org preview of the draft */}
          {mode === 'group' && previewing && (
            <div className="agp-chartwrap">
              <OrgChart
                roots={draftTree}
                emptyLabel={t('team.none')}
                closedLabel={t('team.closed')}
                onPick={() => {}}
              />
            </div>
          )}

          {/* Pipeline */}
          {mode === 'pipeline' && (
            <>
              <div className="agp-namerow">
                <label className="agp-namelabel">{t('pipe.nameLabel')}</label>
                <input
                  className="ui-input"
                  value={pipeName}
                  placeholder={t('pipe.nameDefault')}
                  onChange={(e) => setPipeName(e.target.value)}
                />
              </div>
              <div className="agp-stages">
                {stages.map((st, i) => (
                  <div className="agp-stage" key={i}>
                    <div className="agp-stage-head">
                      <span className="agp-stage-num">{i + 1}</span>
                      <input
                        className="ui-input"
                        value={st.name}
                        placeholder={t('pipe.stageName')}
                        onChange={(e) => setStage(i, { name: e.target.value })}
                      />
                      {stages.length > MIN && (
                        <button
                          className="agp-card-remove"
                          title={t('team.removeTip')}
                          onClick={() => removeStage(i)}
                        >
                          <X size={12} />
                        </button>
                      )}
                    </div>
                    <Select
                      className="ui-select"
                      value={st.cli}
                      onChange={(e) => {
                        const cli = e.target.value as Cli
                        setStage(i, { cli, model: modelForCli(st.model, cli) })
                      }}
                    >
                      <option value="claude">Claude</option>
                      <option value="codex">Codex</option>
                    </Select>
                    <ModelSelect cli={st.cli} configDir={cfgDir} current={st.model} className="ui-select"
                      value={st.model}
                      onChange={(e) => setStage(i, { model: e.target.value })} />
                    <textarea
                      className="ui-textarea agp-stage-role"
                      value={st.role}
                      placeholder={t('pipe.role')}
                      onChange={(e) => setStage(i, { role: e.target.value })}
                    />
                    {agentSelectEl(st.agent, (v) => setStage(i, { agent: v }))}
                  </div>
                ))}
                <button className="agp-addcard agp-addstage" onClick={addStage}>
                  {t('pipe.addStage')}
                </button>
              </div>
            </>
          )}

          {/* Draft actions */}
          <div className="agp-actions">
            {mode === 'bind' ? null : mode === 'group' ? (
              <>
                <Button className="flex-auto min-w-0" onClick={() => setPreviewing((p) => !p)}>
                  {previewing ? <ArrowLeft size={13} /> : <Eye size={13} />}
                  {previewing ? t('team.backToSetup') : t('team.preview')}
                </Button>
                <Button variant="primary" className="flex-auto min-w-0" onClick={doCreate}>
                  <Users size={13} /> {t('team.create')}
                </Button>
              </>
            ) : (
              <Button
                variant="primary"
                className="agp-runbtn flex-auto min-w-0"
                disabled={stages.filter((s) => s.name.trim()).length < MIN}
                onClick={doCreatePipeline}
              >
                <GitBranch size={13} /> {t('pipe.create')}
              </Button>
            )}
          </div>
        </div>
      )}

      {/* ---- Group tab ---- */}
      {shown && (
        <div className="agp-body">
          {editing ? (
            <>
              <div className="agp-namerow">
                <label className="agp-namelabel">{t('team.name')}</label>
                <input
                  className="ui-input"
                  defaultValue={shown.group}
                  key={shown.group}
                  placeholder={t('team.nameDefault')}
                  onBlur={(e) => doRenameGroup(shown, e.target.value)}
                />
              </div>
              <div className="agp-grid">
                {shown.members.map((m, i) => (
                  <div className={`agp-card${i === 0 ? ' agp-main' : ''}`} key={m.chatKey}>
                    <div className="agp-card-head">
                      <span className="agp-card-badge">
                        {i === 0 ? t('team.main') : `#${i + 1}`}
                      </span>
                      {i > 0 && shown.members.length > MIN && (
                        <button
                          className="agp-card-remove"
                          title={t('team.removeTip')}
                          onClick={() => doRemoveMember(shown, m)}
                        >
                          <X size={12} />
                        </button>
                      )}
                    </div>
                    <div className="agp-card-namerow">
                      <AvatarPicker
                        name={m.name}
                        override={m.avatar}
                        onPick={(spec) => {
                          updateMember(workspace, shown.group, m.chatKey, { avatar: spec })
                          setChatAvatar(m.chatKey, spec)
                        }}
                      />
                      <input
                        className="ui-input"
                        defaultValue={m.name}
                        key={`n${m.chatKey}`}
                        placeholder={i === 0 ? t('team.mainName') : t('team.memberName', { n: i })}
                        onBlur={(e) => doRenameMember(shown, m, e.target.value)}
                      />
                    </div>
                    <input
                      className="ui-input"
                      defaultValue={m.persona ?? ''}
                      key={`p${m.chatKey}`}
                      placeholder={t('team.personaPlaceholder')}
                      onBlur={(e) =>
                        updateMember(workspace, shown.group, m.chatKey, {
                          persona: e.target.value.trim() || null
                        })
                      }
                    />
                    <div className="agp-card-row">
                      <label className="agp-card-label">{t('team.agentCli')}</label>
                      <Select
                        className="ui-select"
                        value={m.cli ?? 'claude'}
                        onChange={(e) => {
                          const cli = e.target.value as Cli
                          updateMember(workspace, shown.group, m.chatKey, {
                            cli,
                            model: modelForCli(m.model, cli)
                          })
                        }}
                      >
                        <option value="claude">Claude</option>
                        <option value="codex">Codex</option>
                      </Select>
                    </div>
                    <div className="agp-card-row">
                      <label className="agp-card-label">{t('team.model')}</label>
                      <ModelSelect cli={m.cli} configDir={cfgDir} current={m.model} className="ui-select"
                        value={m.model}
                        onChange={(e) =>
                          updateMember(workspace, shown.group, m.chatKey, { model: e.target.value })
                        } />
                    </div>
                    <div className="agp-card-row">
                      <label className="agp-card-label">{t('team.reportsTo')}</label>
                      {i === 0 ? (
                        <Select className="ui-select" disabled value="">
                          <option value="">{t('team.noParent')}</option>
                        </Select>
                      ) : (
                        <Select
                          className="ui-select"
                          value={m.parent ?? 0}
                          onChange={(e) =>
                            updateMember(workspace, shown.group, m.chatKey, {
                              parent: Number(e.target.value)
                            })
                          }
                        >
                          {shown.members.map((mm, j) =>
                            j === i ? null : (
                              <option key={j} value={j}>
                                {mm.name}
                              </option>
                            )
                          )}
                        </Select>
                      )}
                    </div>
                    {agentSelectEl(m.agent ?? '', (v) =>
                      updateMember(workspace, shown.group, m.chatKey, { agent: v || null })
                    )}
                  </div>
                ))}
                {shown.members.length < MAX && (
                  <button className="agp-addcard" onClick={() => doAddToGroup(shown)}>
                    <Plus size={14} /> {t('team.add')}
                  </button>
                )}
              </div>
              <div className="agp-editnote">{t('team.editNote')}</div>
            </>
          ) : (
            <div className="agp-chartwrap">
              {showChart && (
                <OrgChart
                  roots={groupTree(shown)}
                  emptyLabel={t('team.none')}
                  closedLabel={t('team.closed')}
                  onPick={(n) => onPickNode(shown, n)}
                />
              )}
            </div>
          )}
          {!editing && adopting && (
            <div className="agp-adopt">
              <div className="agp-adopt-head">
                <span>{t('team.adopt')}</span>
                <button className="agp-card-remove" onClick={() => setAdopting(false)} title={t('common.close')}>
                  <X size={12} />
                </button>
              </div>
              {freePanes().length === 0 ? (
                <div className="agp-chart-empty">{t('team.noneToAdopt')}</div>
              ) : (
                <PanePicker
                  panes={freePanes()}
                  picked={bindPicked}
                  showFolder={multiRoot}
                  onToggle={(id) => setBindPicked((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]))}
                />
              )}
              <Button
                variant="primary"
                disabled={!freePanes().some((p) => bindPicked.includes(p.id))}
                onClick={() => doAdoptIntoGroup(shown)}
              >
                <Link2 size={13} /> {t('team.adoptGo')}
              </Button>
            </div>
          )}
          {!editing && <GroupTalk workspace={workspace} group={shown.group} />}
          <div className="agp-actions">
            {editing ? (
              <Button variant="primary" className="flex-auto min-w-0" onClick={() => setEditing(false)}>
                <Check size={13} /> {t('team.editDone')}
              </Button>
            ) : (
              <>
                <Button className="flex-auto min-w-0" onClick={() => setEditing(true)}>
                  <Pencil size={13} /> {t('team.edit')}
                </Button>
                <Button className="flex-auto min-w-0" onClick={() => doAddToGroup(shown)}>
                  <UserPlus size={13} /> {t('team.addToGroup')}
                </Button>
                <Button
                  className="flex-auto min-w-0"
                  onClick={() => {
                    setBindPicked([])
                    setAdopting((a) => !a)
                  }}
                >
                  <Link2 size={13} /> {t('team.adopt')}
                </Button>
                <Button
                  className="agp-danger flex-auto min-w-0"
                  onClick={() => doDeleteGroup(shown)}
                >
                  <Trash2 size={13} /> {t('team.deleteGroup')}
                </Button>
              </>
            )}
          </div>
        </div>
      )}

      {/* ---- Goal board tab ---- */}
      {shownGoal && <GoalBoard goal={shownGoal} workspace={workspace} />}

      {/* ---- Pipeline run tab ---- */}
      {shownRun && (
        <div className="agp-body">
          <div className="agp-run">
            <div className="agp-run-head">
              <GitBranch size={14} />
              <span className="agp-run-name">{shownRun.name}</span>
              <span className={`agp-run-badge${shownRun.done ? ' done' : ' running'}`}>
                {shownRun.done ? t('pipe.doneLabel') : t('pipe.running')}
              </span>
            </div>
            {shownRun.task && <div className="agp-run-task">{shownRun.task}</div>}
            <ol className="agp-run-stages">
              {shownRun.stages.map((s, i) => (
                <li
                  key={i}
                  className={`agp-run-stage ${s.status}${shownRun.current === i ? ' current' : ''}`}
                  onClick={() => s.chatKey && dock()?.getPanel(s.chatKey)?.api.setActive()}
                >
                  <span className="agp-run-stage-ico">
                    {s.status === 'running' ? (
                      <Loader2 size={13} className="spin" />
                    ) : s.status === 'done' ? (
                      <Check size={13} />
                    ) : s.status === 'error' ? (
                      <AlertCircle size={13} />
                    ) : (
                      <Circle size={13} />
                    )}
                  </span>
                  <span className="agp-run-stage-num">{i + 1}</span>
                  <span className="agp-run-stage-name">{s.name}</span>
                  {s.agent && <span className="agp-run-stage-agent">{s.agent}</span>}
                  {s.model !== 'default' && <span className="agp-run-stage-model">{s.model}</span>}
                </li>
              ))}
            </ol>
          </div>
          <div className="agp-actions">
            {!shownRun.done ? (
              <Button
                className="agp-danger flex-auto min-w-0"
                onClick={() => cancelRun(shownRun.id)}
              >
                <Square size={12} fill="currentColor" /> {t('pipe.stop')}
              </Button>
            ) : (
              <Button
                className="agp-danger flex-auto min-w-0"
                onClick={() => {
                  removeRun(shownRun.id)
                  setActiveTab(null)
                }}
              >
                <Trash2 size={13} /> {t('pipe.removeRun')}
              </Button>
            )}
          </div>
        </div>
      )}

      {/* ---- Saved pipeline tab: run it (with a task) and watch/control it ---- */}
      {shownPipeline && (
        <div className="agp-body">
          <div className="agp-run">
            <div className="agp-run-head">
              <GitBranch size={14} />
              <span className="agp-run-name">{shownPipeline.name}</span>
              {pipelineRun && (
                <span className={`agp-run-badge${pipelineRun.done ? ' done' : ' running'}`}>
                  {pipelineRun.done ? t('pipe.doneLabel') : t('pipe.running')}
                </span>
              )}
            </div>
            {/* task to run this pipeline on */}
            <textarea
              className="ui-textarea agp-task"
              value={runTask}
              placeholder={t('pipe.taskHint')}
              onChange={(e) => setRunTask(e.target.value)}
            />
            {/* stage list: shows the live run status when running, else the plan */}
            <ol className="agp-run-stages">
              {shownPipelineStages.map((s, i) => {
                const status = s.status
                const chatKey = s.chatKey
                const cur = pipelineRun?.current === i
                return (
                  <li
                    key={i}
                    className={`agp-run-stage ${status}${cur ? ' current' : ''}`}
                    onClick={() => chatKey && dock()?.getPanel(chatKey)?.api.setActive()}
                  >
                    <span className="agp-run-stage-ico">
                      {status === 'running' ? (
                        <Loader2 size={13} className="spin" />
                      ) : status === 'done' ? (
                        <Check size={13} />
                      ) : status === 'error' ? (
                        <AlertCircle size={13} />
                      ) : (
                        <Circle size={13} />
                      )}
                    </span>
                    <span className="agp-run-stage-num">{i + 1}</span>
                    <span className="agp-run-stage-name">{s.name}</span>
                    {s.agent && <span className="agp-run-stage-agent">{s.agent}</span>}
                    {s.model !== 'default' && (
                      <span className="agp-run-stage-model">{s.model}</span>
                    )}
                  </li>
                )
              })}
            </ol>
          </div>
          <div className="agp-actions">
            {pipelineRun && !pipelineRun.done ? (
              <Button
                className="agp-danger flex-auto min-w-0"
                onClick={() => cancelRun(pipelineRun.id)}
              >
                <Square size={12} fill="currentColor" /> {t('pipe.stop')}
              </Button>
            ) : (
              <Button
                variant="primary"
                className="agp-runbtn flex-auto min-w-0"
                disabled={runTask.trim() === ''}
                onClick={() => void runPipeline(shownPipeline, runTask)}
              >
                <GitBranch size={13} /> {t('pipe.run')}
              </Button>
            )}
            <Button
              className="agp-danger flex-auto min-w-0"
              onClick={() => {
                if (!window.confirm(t('pipe.confirmDelete', { name: shownPipeline.name }))) return
                removePipeline(workspace, shownPipeline.id)
                setActiveTab(null)
              }}
            >
              <Trash2 size={13} /> {t('pipe.delete')}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

// "3분 전" — a timeline is read newest-last, so how long ago matters more than
// the clock time.
function ago(at: number, t: TFn): string {
  const mins = Math.floor((Date.now() - at) / 60000)
  if (mins < 1) return t('team.justNow')
  if (mins < 60) return t('team.minsAgo', { n: mins })
  return t('team.hoursAgo', { n: Math.floor(mins / 60) })
}

// Telling the group something, and watching what it does about it.
//
// Both halves were missing: there was no way to put a task to a team except by
// finding its lead's pane and typing there, and the exchanges that followed
// happened inside the members' own panes where nobody could follow them. The
// box below sends to the whole group (or just the lead), and the list under it
// is every ask, answer and refusal in this group, newest last.
function GroupTalk({ workspace, group }: { workspace: string; group: string }): JSX.Element {
  const t = useT()
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  // Who the message goes to. Empty = the lead, which is the default on purpose:
  // telling a TEAM something should go through whoever runs it, and the lead can
  // then hand work out and put the answers together. Sending to everyone at once
  // (the old default, and the old ONLY other choice) produced three unrelated
  // answers to the user with nobody collecting them — the org chart existed and
  // was ignored.
  const [picked, setPicked] = useState<string[]>([])
  const inputRef = useRef<HTMLInputElement>(null)
  // Korean input commits a syllable on the same Enter that sends. Send read
  // React's state, which still lagged the DOM, and the IME then put the
  // in-progress syllable back into the cleared box — every message left its last
  // word behind. So: ignore Enter mid-composition, and take the text from the
  // DOM, which is where the committed characters actually are.
  const composing = useRef(false)
  // The selector must return what is IN the store, never a fresh value: zustand
  // compares with Object.is, so a `?? []` inside it hands back a new array on
  // every render and the component re-renders forever ("Maximum update depth
  // exceeded"). Default outside the selector.
  const events = useGroupLog((s) => s.byWorkspace[workspace])
  const mine = (events ?? []).filter((e) => e.group === group)
  const endRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    scrollWithin(endRef.current, 'end')
  }, [mine.length])

  const roster = (useAgentGroups((s) => s.byWorkspace[workspace]) ?? []).find((g) => g.group === group)
  const titleOf = (key?: string): string => {
    if (!key) return ''
    if (key === 'user') return t('team.you')
    const m = roster?.members.find((x) => x.chatKey === key)
    return m?.name ?? key.slice(0, 9)
  }

  const send = async (): Promise<void> => {
    const msg = (inputRef.current?.value ?? text).trim()
    // Not gated on `sending` any more: waiting for one member's answer must not
    // stop you talking to the team. The box stays usable and the wait is shown
    // as a pill you can dismiss.
    if (!msg || !roster?.members.length) return
    setSending(true)
    setText('')
    if (inputRef.current) inputRef.current.value = ''
    const targets = picked.length
      ? roster.members.filter((m) => picked.includes(m.chatKey))
      : roster.members.slice(0, 1) // the lead
    useGroupLog.getState().add({
      ws: workspace,
      group,
      kind: 'ask',
      from: 'user',
      text: targets.length === 1 ? msg : `[${targets.map((m) => m.name).join(', ')}] ${msg}`
    })
    try {
      // The user is not an agent, so this goes through the same delegation path
      // the agents use — one pane at a time, each answer tied to its question.
      await Promise.all(
        targets.map(async (m) => {
          // Members can be chat panes OR CLIs running in riven terminals; both
          // are asked the same way from here (see state/askAgent).
          const entry = rosterEntry(workspace, m.chatKey)
          if (!entry) return
          const reply = await askAnyAgent(entry, msg, workspace, { timeoutText: t('team.noReply') })
          useGroupLog.getState().add({ ws: workspace, group, kind: 'reply', from: m.chatKey, text: reply })
        })
      )
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="agp-talk">
      <div className="agp-talk-log">
        {mine.length === 0 && <div className="agp-talk-empty">{t('team.logEmpty')}</div>}
        {mine.map((e, i) => {
          // A run of entries from the same speaker reads as one block: the name
          // is printed once and the rest are indented under it. One line per
          // event with the name repeated was a wall nobody could follow.
          const prev = mine[i - 1]
          const runOn = prev && prev.from === e.from && prev.kind === e.kind && e.at - prev.at < 60_000
          return (
            <div key={e.id} className={`agp-ev agp-ev-${e.kind}${runOn ? ' run-on' : ''}`}>
              {!runOn && (
                <div className="agp-ev-head">
                  <span className="agp-ev-who">{titleOf(e.from)}</span>
                  {e.to && <span className="agp-ev-to">→ {titleOf(e.to)}</span>}
                  <span className="agp-ev-kind">{t(`team.ev.${e.kind}`)}</span>
                  <time className="agp-ev-at">{ago(e.at, t)}</time>
                </div>
              )}
              <div className="agp-ev-text">{e.text}</div>
            </div>
          )
        })}
        <div ref={endRef} />
      </div>
      {sending && (
        <div className="agp-talk-waiting">
          <Loader2 size={11} className="spin" />
          {t('team.waiting')}
          <button className="agp-talk-drop" onClick={() => setSending(false)}>
            {t('team.stopWaiting')}
          </button>
        </div>
      )}
      <div className="agp-talk-to">
        <span className="agp-talk-tolabel">{t('team.sendTo')}</span>
        <button
          className={`agp-chip${picked.length === 0 ? ' on' : ''}`}
          onClick={() => setPicked([])}
          title={t('team.toLeadHint')}
        >
          <User size={11} /> {roster?.members[0]?.name ?? t('team.lead')}
        </button>
        {(roster?.members ?? []).slice(1).map((m) => (
          <button
            key={m.chatKey}
            className={`agp-chip${picked.includes(m.chatKey) ? ' on' : ''}`}
            onClick={() =>
              setPicked((p) => (p.includes(m.chatKey) ? p.filter((k) => k !== m.chatKey) : [...p, m.chatKey]))
            }
          >
            {m.name}
          </button>
        ))}
        <button
          className={`agp-chip${picked.length > 0 && picked.length === (roster?.members.length ?? 0) ? ' on' : ''}`}
          onClick={() => setPicked((roster?.members ?? []).map((m) => m.chatKey))}
          title={t('team.toEveryoneHint')}
        >
          <Users size={11} /> {t('team.everyone')}
        </button>
      </div>
      <div className="agp-talk-box">
        <input
          ref={inputRef}
          className="agp-talk-input"
          value={text}
          placeholder={t('team.talkPlaceholder')}
          onChange={(e) => setText(e.target.value)}
          onCompositionStart={() => (composing.current = true)}
          onCompositionEnd={() => (composing.current = false)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey) return
            // Let the IME finish the syllable this Enter is committing.
            if (composing.current || e.nativeEvent.isComposing) return
            e.preventDefault()
            void send()
          }}
        />

        <Button variant="primary" disabled={!text.trim()} onClick={() => void send()}>
          {t('team.send')}
        </Button>
      </div>
    </div>
  )
}

// The goal board: what the team is converging on, what it has cost so far, and
// the button that ends it.
//
// Nothing stops a goal on its own — that was the decision — so this view is the
// safeguard: the spend is on screen at all times (rounds, turns, how long it has
// been going), and Stop is always one click away. A person can also put a line
// on the board between rounds, which is the cheapest way to correct a team that
// has drifted.
function GoalBoard({ goal, workspace }: { goal: Goal; workspace: string }): JSX.Element {
  const t = useT()
  const [text, setText] = useState('')
  const postRef = useRef<HTMLInputElement>(null)
  const composing = useRef(false)
  const roster = (useAgentGroups((s) => s.byWorkspace[workspace]) ?? []).find((g) => g.group === goal.group)
  const nameOf = (key: string): string =>
    key === 'user' ? t('team.you') : roster?.members.find((m) => m.chatKey === key)?.name ?? key.slice(0, 9)
  const mins = Math.max(1, Math.round(((goal.endedAt ?? Date.now()) - goal.startedAt) / 60000))

  const stop = (): void => {
    // End the turns this goal has in flight as well as the goal itself: a member
    // mid-answer would otherwise keep going (and keep spending) after "stop".
    for (const m of roster?.members ?? []) interruptPane(m.chatKey)
    useGoals.getState().stop(goal.id)
  }

  return (
    <div className="agp-body agp-goal">
      <div className="agp-goal-head">
        <div className="agp-goal-title">{goal.goal}</div>
        <div className="agp-goal-done">{t('goal.doneWhen')}: {goal.doneWhen}</div>
        <div className="agp-goal-meta">
          <span className={`agp-goal-status s-${goal.status}`}>{t(`goal.status.${goal.status}`)}</span>
          <span>{t('goal.spend', { rounds: goal.round, turns: goal.turns, mins })}</span>
          {goal.artifact && <span className="agp-goal-artifact">{goal.artifact}</span>}
          {goal.status === 'open' && (
            <Button className="agp-danger" onClick={stop}>
              <Square size={12} /> {t('goal.stop')}
            </Button>
          )}
        </div>
      </div>

      <div className="agp-goal-posts">
        {goal.posts.length === 0 && <div className="agp-talk-empty">{t('goal.empty')}</div>}
        {goal.posts.map((p) => (
          <div key={p.id} className={`agp-post k-${p.kind}`}>
            <div className="agp-post-head">
              <span className="agp-post-by">{nameOf(p.by)}</span>
              <span className="agp-post-kind">
                R{p.round} · {t(`goal.kind.${p.kind}`)}
              </span>
            </div>
            <div className="agp-post-text">{p.text}</div>
          </div>
        ))}
      </div>

      {goal.summary && (
        <div className="agp-goal-summary">
          <b>{t('goal.conclusion')}</b>
          <div>{goal.summary}</div>
        </div>
      )}

      {goal.status === 'open' && (
        <div className="agp-talk-box">
          <input
            ref={postRef}
            className="agp-talk-input"
            value={text}
            placeholder={t('goal.postPlaceholder')}
            onChange={(e) => setText(e.target.value)}
            onCompositionStart={() => (composing.current = true)}
            onCompositionEnd={() => (composing.current = false)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.shiftKey) return
              if (composing.current || e.nativeEvent.isComposing) return
              const value = (postRef.current?.value ?? text).trim()
              if (!value) return
              e.preventDefault()
              useGoals.getState().post(goal.id, { round: goal.round, by: 'user', kind: 'note', text: value })
              setText('')
              if (postRef.current) postRef.current.value = ''
            }}
          />
        </div>
      )}
    </div>
  )
}
