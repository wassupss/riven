import { useEffect, useRef, useState } from 'react'
import { Select } from '@/components/ui/Controls'
import {
  Plus,
  X,
  Users,
  GitBranch,
  Trash2,
  UserPlus,
  Check,
  Loader2,
  Circle,
  AlertCircle,
  Square,
  User,
  Target,
  TerminalSquare,
  Folder,
  Link2,
  ArrowUp
} from 'lucide-react'
import { askChatTurn, useAgents, agentsForWorkspace, resolveAgent, interruptPane } from '../../state/agents'
import {
  useAgentGroups,
  type AgentGroup,
  type TeamTask
} from '../../state/agentGroups'
import { addChat,
  reopenChat, getActiveApi, getApiFor, setChatTitle, setChatAvatar, type SplitDir } from '../registry'
import { pathOf, rootsOfWid, useSession } from '../../state/session'
import { usePipelineRuns, type RunStage } from '../../state/pipelineRuns'
import { useGroupLog, activeEdges } from '../../state/groupLog'
import { askAnyAgent, rosterEntry } from '../../state/askAgent'
import { rosterFor, useRoster } from '../../state/roster'
import { useGoals, type Goal } from '../../state/goals'
import { modelForCli, type Cli } from '../../lib/models'
import { ModelSelect } from '../../components/ModelOptions'
import { claudeConfigDirFor } from '../../state/settings'
import { usePipelines, type PipelineDef } from '../../state/pipelines'
import { useT, type TFn } from '../../i18n'
import { useUI } from '../../state/ui'
import '../../styles/team.css'
import { tintStyle } from '../../lib/avatar'
import '../../styles/agent-group.css'
import { scrollWithin } from '../../lib/scrollWithin'
import { Button } from '@/components/ui/button'
import { teamColor } from '../../lib/teamColor'

// A member pane's tab title: "name · group" so the tab shows who it is and which
// team it belongs to.
const memberTitle = (name: string, group: string): string =>
  group.trim() ? `${name} · ${group.trim()}` : name

const MIN = 2
const MAX = 8
// Members stack vertically to the right of the lead, at most this many per column;
// overflow starts a new column further right.
const MAX_PER_COL = 3
const PIPE_TIMEOUT_MS = 300_000

// ---- draft (compose) shapes -------------------------------------------------

// A folder's short name: what a chip can hold.
const folderName = (p: string): string => p.replace(/\/+$/, '').split('/').pop() || p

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

// The team as a list: one row per member, the people who report to it indented
// under it.
//
// It was an org chart of boxes joined by rails. Boxes need width, a side panel
// has none, and the chart scrolled sideways with half a card showing. A row
// holds the same facts (who, what it owns, what it runs on, what it is doing)
// in any width, and a tree reads as one when it is indented.
function TeamRow({ node, depth, closedLabel, onPick }: {
  node: TreeNode
  depth: number
  closedLabel: string
  onPick: (n: TreeNode) => void
}): JSX.Element {
  const t = useT()
  // The agent's colour identifies it here and on its tab: the same face in both.
  const tint = tintStyle(node.name, node.avatar, 'var(--bg-2)')
  // What it is doing, in the order that matters: waiting on YOU beats working,
  // and a finished answer nobody has read yet beats plain idle.
  const kind = !node.open ? 'closed' : node.attention ? 'attention' : node.busy ? 'busy' : node.done ? 'done' : 'idle'
  const state =
    kind === 'closed'
      ? closedLabel
      : kind === 'attention'
        ? t('team.needsYou')
        : kind === 'busy'
          ? t('team.busy')
          : kind === 'done'
            ? t('team.answered')
            : t('team.idle')
  return (
    <>
      <button
        className={`agp-row s-${kind}${node.flowIn ? ' flow' : ''}`}
        style={{ paddingLeft: 10 + depth * 16 }}
        onClick={() => onPick(node)}
        title={node.sub || undefined}
      >
        <span className="agp-row-face" style={tint ? { background: tint.color } : undefined} aria-hidden />
        <span className="agp-row-main">
          <span className="agp-row-top">
            <span className="agp-row-name">{node.name || '?'}</span>
            {node.isMain && <span className="agp-row-lead">{t('team.lead')}</span>}
            <span className={`agp-row-state s-${kind}`}>{state}</span>
          </span>
          {(node.folder || node.sub || node.cli === 'codex' || node.terminal || (node.model && node.model !== 'default')) && (
            <span className="agp-row-meta">
              {node.folder && (
                <span className="agp-tag" title={node.folder}>
                  <Folder size={9} /> {folderName(node.folder)}
                </span>
              )}
              {node.model && node.model !== 'default' && <span className="agp-tag">{node.model}</span>}
              {node.cli === 'codex' && <span className="agp-tag">codex</span>}
              {node.terminal && (
                <span className="agp-tag">
                  <TerminalSquare size={9} /> {node.terminalCli ?? 'cli'}
                </span>
              )}
              {node.sub && <span className="agp-row-sub">{node.sub}</span>}
            </span>
          )}
        </span>
        {/* A bar along the bottom edge while it works: a row in a flow should
            look like it is running, not merely be labelled as such. */}
        {node.busy && <span className="agp-row-run" aria-hidden />}
      </button>
      {node.children.map((c) => (
        <TeamRow key={c.idx} node={c} depth={depth + 1} closedLabel={closedLabel} onPick={onPick} />
      ))}
    </>
  )
}

function TeamList({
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
    <div className="agp-team-list">
      {roots.map((r) => (
        <TeamRow key={r.idx} node={r} depth={0} closedLabel={closedLabel} onPick={onPick} />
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
    setMemberChatKey,
    renameGroup,
    deleteGroup,
    patchGroup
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
  // '@auto' = the first team (or the empty state); null = a new pipeline's form.
  const [activeTab, setActiveTab] = useState<string | null>('@auto')
  const isAuto = activeTab === '@auto'
  // The folders of this workspace. With several, a member can be given one.
  const sessions = useSession((s) => s.sessions)
  const roots = rootsOfWid(workspace, sessions)
  const multiRoot = roots.length > 1
  const shownGoal = activeTab?.startsWith('goal:')
    ? goals.find((g) => g.id === activeTab.slice('goal:'.length))
    : undefined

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
    activeTab && !isRunTab && !isPipeTab
      ? (groups.find((g) => g.group === activeTab) ?? (isAuto || !activeTab.includes(':') ? (groups[0] ?? null) : null))
      : null
  const shownRun = isRunTab ? (runs.find((r) => `run:${r.id}` === activeTab) ?? null) : null
  const shownPipeline = isPipeTab
    ? (pipelines.find((p) => `pipe:${p.id}` === activeTab) ?? null)
    : null
  const onDraft = activeTab === null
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

  // A "run as custom agent" dropdown (.claude/agents). Always shown; when none are
  // defined it still appears with a hint so the option is discoverable.
  const agentSelectEl = (value: string, onChange: (v: string) => void): JSX.Element => (
    <label className="agp-field">
      <span>{t('team.agent')}</span>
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
    </label>
  )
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
  // Disbanding a team takes the team away, not the panes: they were open before
  // it and go on as they were.
  const doDeleteGroup = (g: AgentGroup): void => {
    if (!window.confirm(t('team.confirmDisband', { group: g.group }))) return
    deleteGroup(workspace, g.group)
    setActiveTab('@auto')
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
  // ---- trees ----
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

  return (
    <div className="agent-group-panel">
      {/* Tab strip: draft + one per open group */}
      <div className="agp-tabs" role="tablist">
        {groups.map((g) => (
          <button
            key={g.group}
            className={`agp-tab${shown?.group === g.group ? ' on' : ''}`}
            onClick={() => {
              setActiveTab(g.group)
            }}
          >
            <span className="team-dot" style={{ background: teamColor(g.color) }} aria-hidden />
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
        <button className="agp-tab agp-tab-new" onClick={() => useUI.getState().setTeamBind({ ws: workspace })}>
          <Plus size={12} /> {t('team.newTeam')}
        </button>
        <button
          className={`agp-tab agp-tab-new${onDraft ? ' on' : ''}`}
          onClick={() => {
            setActiveTab(null)
          }}
        >
          <Plus size={12} /> {t('pipe.modePipeline')}
        </button>
      </div>

      {/* ---- Nothing yet: what a team is, and the one way to make one ---- */}
      {isAuto && groups.length === 0 && (
        <div className="agp-empty">
          <Users size={22} />
          <div className="agp-empty-title">{t('team.emptyTitle')}</div>
          <div className="agp-empty-text">{t('team.emptyText')}</div>
          <Button variant="primary" onClick={() => useUI.getState().setTeamBind({ ws: workspace })}>
            <Link2 size={13} /> {t('team.bindMenu')}
          </Button>
        </div>
      )}

      {/* ---- A new pipeline ---- */}
      {onDraft && (
        <div className="agp-body">
          {/* Pipeline */}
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
          <div className="agp-actions">
            <Button
              variant="primary"
              className="agp-runbtn flex-auto min-w-0"
              disabled={stages.filter((s) => s.name.trim()).length < MIN}
              onClick={doCreatePipeline}
            >
              <GitBranch size={13} /> {t('pipe.create')}
            </Button>
          </div>
        </div>
      )}

      {/* ---- The team board ---- */}
      {shown && (
        <div className="agp-team">
          <div className="agp-team-bar">
            <span className="team-dot" style={{ background: teamColor(shown.color) }} aria-hidden />
            <input
              className="agp-team-title"
              defaultValue={shown.group}
              key={shown.group}
              aria-label={t('team.name')}
              onBlur={(e) => doRenameGroup(shown, e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            />
            <span className="agp-team-tools">
              <button
                className="agp-icon"
                title={t('team.addMenu')}
                onClick={() => useUI.getState().setTeamBind({ ws: workspace, group: shown.group })}
              >
                <UserPlus size={14} />
              </button>
              <button className="agp-icon danger" title={t('team.disband')} onClick={() => doDeleteGroup(shown)}>
                <Trash2 size={13} />
              </button>
            </span>
          </div>
          <div className="agp-team-top">
            <input
              className="agp-goal-input"
              defaultValue={shown.goal ?? ''}
              key={`goal:${shown.group}:${shown.goal ?? ''}`}
              placeholder={t('team.goalPlaceholder')}
              onBlur={(e) => {
                const goal = e.target.value.trim()
                if (goal !== (shown.goal ?? '')) patchGroup(workspace, shown.group, { goal })
              }}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            />
            <TeamList
              roots={groupTree(shown)}
              emptyLabel={t('team.none')}
              closedLabel={t('team.closed')}
              onPick={(n) => onPickNode(shown, n)}
            />
            <TeamTasks workspace={workspace} team={shown} />
          </div>
          <GroupTalk workspace={workspace} group={shown.group} />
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

// What is left of the goal: the list every member reads and writes
// (riven_team_tasks), and the person can too.
function TeamTasks({ workspace, team }: { workspace: string; team: AgentGroup }): JSX.Element {
  const t = useT()
  const patch = useAgentGroups((s) => s.patchGroup)
  const tasks = team.tasks ?? []
  const nameOf = (key?: string | null): string => (key ? (team.members.find((m) => m.chatKey === key)?.name ?? '') : '')
  const set = (next: TeamTask[]): void => patch(workspace, team.group, { tasks: next })
  const done = tasks.filter((x) => x.status === 'done').length
  return (
    <div className="agp-tasks">
      <div className="agp-tasks-head">
        {t('team.tasks')}
        {tasks.length > 0 && (
          <span>
            {done}/{tasks.length}
          </span>
        )}
      </div>
      {tasks.map((task) => (
        <div className={`agp-task s-${task.status}`} key={task.id} title={task.note || undefined}>
          <button
            className="agp-task-box"
            title={t(task.status === 'done' ? 'team.taskReopen' : 'team.taskDone')}
            onClick={() =>
              set(tasks.map((x) => (x.id === task.id ? { ...x, status: x.status === 'done' ? 'todo' : 'done' } : x)))
            }
          >
            {task.status === 'done' ? <Check size={10} /> : task.status === 'doing' ? <Loader2 size={10} className="spin" /> : null}
          </button>
          <span className="agp-task-text">{task.text}</span>
          {nameOf(task.owner) && <span className="agp-tag">{nameOf(task.owner)}</span>}
          <button className="agp-icon danger agp-task-x" title={t('team.removeTip')} onClick={() => set(tasks.filter((x) => x.id !== task.id))}>
            <X size={11} />
          </button>
        </div>
      ))}
      <input
        className="agp-task-add"
        placeholder={t('team.taskAdd')}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
          const text = e.currentTarget.value.trim()
          if (!text) return
          const id = String(tasks.reduce((n, x) => Math.max(n, Number(x.id) || 0), 0) + 1)
          set([...tasks, { id, text, status: 'todo', by: 'user', at: Date.now() }])
          e.currentTarget.value = ''
        }}
      />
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
          // is printed once and the rest sit under it.
          const prev = mine[i - 1]
          const runOn = prev && prev.from === e.from && prev.kind === e.kind && e.at - prev.at < 60_000
          if (e.kind === 'roster')
            return (
              <div key={e.id} className="agp-msg-note">
                {e.text}
              </div>
            )
          const me = e.from === 'user'
          const member = roster?.members.find((x) => x.chatKey === e.from)
          const tint = member ? tintStyle(member.name, member.avatar, 'var(--bg-2)') : null
          return (
            <div key={e.id} className={`agp-msg${me ? ' me' : ''}${e.kind === 'error' ? ' error' : ''}${runOn ? ' run-on' : ''}`}>
              {!runOn && (
                <div className="agp-msg-head">
                  {!me && (
                    <span
                      className="agp-row-face"
                      style={{ background: tint ? tint.color : teamColor(roster?.color) }}
                      aria-hidden
                    />
                  )}
                  <span className="agp-msg-who">{titleOf(e.from)}</span>
                  {e.to && <span className="agp-msg-to">→ {titleOf(e.to)}</span>}
                  <time className="agp-msg-at">{ago(e.at, t)}</time>
                </div>
              )}
              <MsgText text={e.text} />
            </div>
          )
        })}
        {sending && (
          <div className="agp-talk-waiting">
            <Loader2 size={11} className="spin" />
            {t('team.waiting')}
            <button className="agp-talk-drop" onClick={() => setSending(false)}>
              {t('team.stopWaiting')}
            </button>
          </div>
        )}
        <div ref={endRef} />
      </div>
      <div className="agp-compose">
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
          <button className="agp-send" disabled={!text.trim()} onClick={() => void send()} title={t('team.send')}>
            <ArrowUp size={14} />
          </button>
        </div>
      </div>
    </div>
  )
}

// One message's text. A member's answer can be pages long; the conversation
// shows the start of it and opens the rest on request.
function MsgText({ text }: { text: string }): JSX.Element {
  const t = useT()
  const [open, setOpen] = useState(false)
  const long = text.length > 420 || text.split('\n').length > 8
  return (
    <div className="agp-msg-body">
      <div className={`agp-msg-text${long && !open ? ' clamp' : ''}`}>{text}</div>
      {long && (
        <button className="agp-msg-more" onClick={() => setOpen((o) => !o)}>
          {open ? t('team.less') : t('team.moreText')}
        </button>
      )}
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
