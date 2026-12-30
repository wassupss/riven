// The CLI chat view's model (experimental): what services/clichat sends
// ('clichat:event') folded into something to draw. Pure, so it is tested
// without a pane.
//
// Rust sends transcript ITEMS (already branch-resolved: a rewind arrives as
// a reset), the session STATE from hooks, a best-effort PREVIEW of the reply
// still streaming, and PERMISSION requests. The view groups items into
// turns: a user message, then everything the agent did for it.

import { toolOutcome } from './toolOutcome'

export type CliItem =
  | { kind: 'answer'; key: string; question: string; answer: string }
  | { kind: 'user'; key: string; text: string; command: string | null; images: number; previews?: string[] }
  | { kind: 'text'; key: string; msgId: string; text: string }
  | { kind: 'thinking'; key: string; text: string }
  | { kind: 'tool'; key: string; toolId: string; name: string; input: unknown }
  | { kind: 'toolResult'; key: string; toolId: string; text: string; isError: boolean; replies?: QuestionReply[] }
  | {
      kind: 'usage'
      key: string
      msgId: string
      model: string
      input: number
      cacheWrite: number
      cacheRead: number
      output: number
    }
  | { kind: 'compact'; key: string; trigger: string; preTokens: number }
  | { kind: 'note'; key: string; level: string; text: string }
  | { kind: 'turnEnd'; key: string; durationMs: number }

export interface CliMenu {
  title: string
  options: { label: string; input: boolean }[]
  selected: number
}

export interface CliState {
  busy: boolean
  /** The CLI is compacting the conversation: working, with nothing to show for it yet. */
  compacting?: boolean
  waiting: boolean
  ready: boolean
  blocked: string | null
  /** Codex: the heading of the screen it is stopped on, when the chat has no card for it. */
  screen?: string | null
  /** Codex: the input line has text on it that is not a message being sent. */
  held?: boolean
  /** Messages Rust holds until the CLI's input line is free. */
  queue?: number
  sessionId: string | null
  dead: boolean
  terminal: boolean
  /** Stopped for being idle; the next message resumes it. */
  parked?: boolean
  /** The next prompt the CLI suggests in its idle input box. */
  suggestion?: string | null
  /** The permission mode the CLI reports (hooks), else the one asked for. */
  mode?: string | null
  /** The model the process was started with (null: the account default). */
  model?: string | null
  /** Resolved rollout values for display only. Never pass these as restart flags. */
  codexSettings?: { model: string; effort?: string | null; sandbox?: string | null; approval?: string | null } | null
  /** Background agents/shells from live transcript events and Stop snapshots. */
  background?: { id: string; type?: string; task_type?: string; status?: string; description?: string }[]
  /** A numbered TUI menu on screen, drawn as a card. */
  menu?: CliMenu | null
  /** The plan an ExitPlanMode menu is asking about. */
  plan?: string | null
  /** A model/mode change or a CLI update waits for the turn to end. */
  restartPending?: boolean
}

export interface CliPermission {
  id: string
  tool: string
  input: unknown
}

export interface QuestionOption {
  label: string
  description?: string
}
export interface Question {
  question: string
  header?: string
  multiSelect?: boolean
  options: QuestionOption[]
}

/** A subagent's progress, under the Agent/Task card that started it. */
export interface AgentProgress {
  agentId: string
  toolId: string
  description: string
  agentType: string
  tools: number
  lastTool: string | null
  lastText: string | null
  /** Every tool it ran, oldest first. */
  steps: string[]
  done: boolean
}

export interface SentDraft {
  raw: string
  atts: Attachment[]
}

export type ReplyMark = { start: number; end: number; bold: boolean; color: string | null }

export type CliEvent = { key: string } & (
  | { kind: 'items'; reset: boolean; items: CliItem[] }
  | ({ kind: 'state' } & CliState)
  | { kind: 'preview'; text: string | null; marks?: ReplyMark[] }
  | { kind: 'permission'; id: string; tool: string | null; input: unknown; suggestions?: unknown }
  | { kind: 'question'; id: string; tool: string | null; input: unknown }
  | { kind: 'permissionDone'; id: string; decision: string }
  | { kind: 'notice'; level: string; text: string }
  | { kind: 'agents'; agents: AgentProgress[] }
  | { kind: 'meta'; title: string | null }
  | { kind: 'exit'; code: number }
  // The page's own: a message handed to the CLI, shown at once (see CliModel.pending).
  | { kind: 'sent'; id: string; text: string; previews?: string[]; draft?: SentDraft }
  // A turn ended (Stop hook, interrupt, the CLI exiting mid-turn): what it
  // answered, for whoever asked (state/cliChats).
  | { key: string; kind: 'settle' }
  | { kind: 'turnDone'; reply: string; error: string | null; interrupted: boolean }
)

export interface CliModel {
  /** Only the local Claude prompt, and only until the first reply or tool. */
  recoverable?: SentDraft
  activityStart: number
  liveModel: string | null
  items: CliItem[]
  state: CliState
  preview: string | null
  previewMarks?: ReplyMark[]
  /** Transcript blocks corresponding to the live reply, in display order. */
  previewHides: string[]
  permissions: CliPermission[]
  questions: CliPermission[]
  agents: Record<string, AgentProgress>
  title: string | null
  notices: { level: string; text: string; at: number }[]
  /**
   * Messages sent and not yet in the transcript. The CLI has to be typed to,
   * take the prompt and write its record before the transcript shows it,
   * which is most of a second; the message is drawn from here meanwhile.
   */
  pending: { id: string; text: string; previews?: string[] }[]
}

const squash = (s: string): string => s.replace(/\s+/g, ' ').trim()
const sameText = (a: string, b: string): boolean => squash(a) === squash(b)

/** The transcript's items with the messages still on their way drawn after them. */
export function withPending(m: CliModel): CliItem[] {
  if (!m.pending.length) return m.items
  return [...m.items, ...m.pending.map((p): CliItem => ({ kind: 'user', key: `pending:${p.id}`, text: p.text, command: null, images: p.previews?.length ?? 0, previews: p.previews }))]
}

export const initialModel = (): CliModel => ({
  activityStart: 0,
  liveModel: null,
  items: [],
  state: { busy: false, waiting: false, ready: false, blocked: null, sessionId: null, dead: false, terminal: false },
  preview: null,
  previewHides: [],
  permissions: [],
  questions: [],
  agents: {},
  title: null,
  notices: [],
  pending: []
})

const MAX_NOTICES = 20

// The message being streamed: the run of text items at the end of the transcript.
// The preview draws out exactly these paragraphs, so nothing pops in at the end.
// A tool or thought before it closes an earlier message, whose text stays put.
function replyOf(items: CliItem[]): { text: string; keys: string[] } {
  let start = items.length
  while (start > 0 && items[start - 1].kind === 'text') start--
  const reply = items.slice(start) as Extract<CliItem, { kind: 'text' }>[]
  return { text: reply.map((i) => i.text).join('\n\n'), keys: reply.map((i) => i.key) }
}

export function reduce(m: CliModel, e: CliEvent): CliModel {
  switch (e.kind) {
    case 'items': {
      if (e.reset) {
        // A reload can already hold a message still shown as pending: the last
        // thing the person said in it is that message, or it has not landed.
        const last = [...e.items].reverse().find((i) => i.kind === 'user')
        const pending = last && last.kind === 'user' ? m.pending.filter((p) => !sameText(p.text, last.text)) : m.pending
        // The transcript was reloaded while a reply was on screen as the preview: keep the
        // preview and hide its transcript copy, as an append would, so it is never shown twice.
        if (m.preview == null) return { ...m, items: e.items, activityStart: 0, liveModel: null, pending }
        const reply = replyOf(e.items)
        return { ...m, items: e.items, activityStart: 0, liveModel: null, pending, previewHides: reply.keys,
          ...(reply.keys.length ? { preview: reply.text, previewMarks: undefined } : {}) }
      }
      // An append can repeat keys after a reattach race; keep the first.
      const seen = new Set(m.items.map((i) => i.key))
      const fresh = e.items.filter((i) => !seen.has(i.key))
      if (!fresh.length) return m
      if (m.recoverable && fresh.some((i) => i.kind === 'text' || i.kind === 'tool')) {
        m = { ...m, recoverable: undefined }
      }
      const items = [...m.items, ...fresh]
      // Only new replies identify the current process. Resumed history may
      // belong to an earlier model, even within the same conversation.
      const liveModel = lastModel(fresh)
      if (liveModel) m = { ...m, liveModel }
      // Messages land in the order they were sent: each one takes the oldest pending.
      const landed = fresh.filter((i) => i.kind === 'user').length
      if (landed && m.pending.length) m = { ...m, pending: m.pending.slice(landed) }
      if (m.preview == null) return { ...m, items }
      // Codex can flush usage and duration separately, while the preview is
      // still catching up. Neither record starts a new assistant message.
      if (m.state.codexSettings && fresh.every((i) => i.kind === 'usage' || i.kind === 'turnEnd')) {
        return { ...m, items }
      }
      // The reply on screen is the preview. Its transcript copy lands now: keep the
      // preview until it has been drawn out (ReplyText), and hide the copy until
      // then, so the answer never vanishes and is never shown twice. A batch that
      // starts with the reply's text keeps this even when a tool follows in the same batch.
      // The reply's own message can open with what was thought before it (and the
      // message the person sent can land in the same read as a short reply): those are
      // not "something else happened", the text after them is still the streamed one.
      let first = 0
      while (first < fresh.length && (fresh[first].kind === 'thinking' || fresh[first].kind === 'usage' || fresh[first].kind === 'user')) first++
      if (first < fresh.length && fresh[first].kind === 'text') {
        // Only up to the end of this batch's leading text: a tool after it belongs to
        // what comes next, not to the reply being drawn out.
        let lead = first
        while (lead < fresh.length && fresh[lead].kind === 'text') lead++
        // The next message is in already (one the CLI had queued): the preview is drawn at
        // the end of the last turn, which is now that message's, so the reply goes in whole
        // where it belongs instead of being drawn out under a message it does not answer.
        // Codex can flush a commentary and its tools together. The preview
        // lives below the tools, so retire it and show the original in place.
        if (fresh.slice(lead).some((i) => i.kind === 'user' || (m.state.codexSettings && i.kind === 'tool'))) {
          return { ...m, items, preview: null, previewMarks: undefined, previewHides: [] }
        }
        const reply = replyOf(items.slice(0, m.items.length + lead))
        return { ...m, items, preview: reply.text, previewMarks: undefined, previewHides: reply.keys }
      }
      // Only the person's own message so far: the reply being streamed is still to come.
      // (One that has landed is over: left up, it would be drawn under the new message.)
      if (first === fresh.length && fresh.every((i) => i.kind === 'user') && m.previewHides.length === 0) return { ...m, items }
      // Anything else (a tool, a thought) first means the streamed message is over and
      // the next one is not the preview's: its text goes in order, the preview goes.
      return { ...m, items, preview: null, previewMarks: undefined, previewHides: [] }
    }
    case 'state': {
      const { key: _key, kind: _kind, ...state } = e
      // A menu replaces the CLI composer. Retire its screen preview and
      // reveal the original Markdown, even if the tool is still running.
      const paused = !!state.menu || !!state.blocked
      return {
        ...m,
        state,
        liveModel: state.dead || state.model !== m.state.model || state.sessionId !== m.state.sessionId ? null : m.liveModel,
        activityStart: state.busy && !m.state.busy && m.state.ready ? m.items.length : m.activityStart,
        // The turn ending does not clear the preview: the Stop hook can arrive a tick
        // before the transcript's text does, and clearing here made the reply vanish and
        // come back whole. The page draws the preview out and settles it ('settle').
        preview: paused ? null : m.preview,
        previewMarks: paused ? undefined : m.previewMarks,
        previewHides: paused ? [] : m.previewHides,
        permissions: state.dead ? [] : m.permissions,
        questions: state.dead ? [] : m.questions
      }
    }
    case 'settle':
      return { ...m, preview: null, previewMarks: undefined, previewHides: [] }
    case 'sent':
      // An automatic handoff can beat the last animation frame. Leave the
      // completed answer in its own turn, above the newly sent message.
      if (!m.state.busy && m.previewHides.length) m = { ...m, preview: null, previewMarks: undefined, previewHides: [] }
      // What a slash command printed (/status) is about the moment it ran:
      // once the conversation moves on it goes, or it came back after the
      // next answer looking like the state of things now.
      return {
        ...m,
        recoverable: e.draft,
        pending: [...m.pending, { id: e.id, text: e.text, previews: e.previews }],
        notices: m.notices.some((n) => n.level === 'output' || n.level === 'quiet') ? m.notices.filter((n) => n.level !== 'output' && n.level !== 'quiet') : m.notices
      }
    case 'preview':
      if (m.preview === e.text || (e.text && (m.state.menu || m.state.blocked))) return m
      // A new streamed message: whatever the old one left hidden goes back in order.
      return { ...m, preview: e.text, previewMarks: e.marks?.length ? e.marks : undefined, previewHides: [], recoverable: e.text ? undefined : m.recoverable }
    case 'permission':
      if (m.permissions.some((p) => p.id === e.id)) return m
      return { ...m, permissions: [...m.permissions, { id: e.id, tool: e.tool ?? '?', input: e.input }] }
    case 'question':
      if (m.questions.some((p) => p.id === e.id)) return m
      return { ...m, questions: [...m.questions, { id: e.id, tool: e.tool ?? 'AskUserQuestion', input: e.input }] }
    case 'permissionDone':
      return {
        ...m,
        permissions: m.permissions.filter((p) => p.id !== e.id),
        questions: m.questions.filter((p) => p.id !== e.id)
      }
    case 'notice':
      return { ...m, notices: [...m.notices, { level: e.level, text: e.text, at: Date.now() }].slice(-MAX_NOTICES) }
    case 'agents': {
      const agents: Record<string, AgentProgress> = {}
      for (const a of e.agents) agents[a.toolId] = a
      return { ...m, agents }
    }
    case 'meta':
      return m.title === e.title ? m : { ...m, title: e.title }
    case 'exit':
      return { ...m, recoverable: undefined, state: { ...m.state, busy: false, dead: true }, preview: null, previewMarks: undefined, previewHides: [], permissions: [], questions: [], pending: [] }
    // The turn is over: a message that has not landed by now will not.
    case 'turnDone':
      return m.pending.length || m.recoverable ? { ...m, pending: [], recoverable: undefined } : m
  }
}

export interface ToolRow {
  key: string
  toolId: string
  name: string
  input: unknown
  result: { text: string; isError: boolean } | null
}

export interface QuestionReply {
  question: string
  answers: string[]
}

// Display-only. Keep the answer next to the transcript item it followed,
// even as the CLI appends more tools and text to the same turn.
export interface ChoiceBlock {
  kind: 'choice'
  key: string
  after: string | null
  replies: QuestionReply[]
}

export type Block =
  | ChoiceBlock
  | { kind: 'text'; key: string; text: string }
  | { kind: 'thinking'; key: string; text: string }
  | { kind: 'tool'; tool: ToolRow }
  | { kind: 'note'; key: string; level: string; text: string }
  | { kind: 'compact'; key: string; trigger: string; preTokens: number }

export interface PlanStep {
  text: string
  status: 'pending' | 'in_progress' | 'completed'
}

// Only recognized, successful plan snapshots take the place of a tool row.
function planSteps(tool: ToolRow): PlanStep[] | undefined {
  if (tool.name !== 'TodoWrite' && tool.name !== 'update_plan') return
  if (!tool.result || toolOutcome(false, tool.result) !== 'done') return
  const claude = tool.name === 'TodoWrite'
  const input = tool.input as { todos?: unknown; plan?: unknown } | null
  const list = claude ? input?.todos : input?.plan
  if (!Array.isArray(list) || !list.length) return
  const steps: PlanStep[] = []
  for (const item of list) {
    const text = claude ? item?.content : item?.step
    const status = item?.status
    if (typeof text !== 'string' || !text.trim() || !['pending', 'completed', 'in_progress'].includes(status)) return
    steps.push({ text: text.trim(), status })
  }
  return steps
}

/**
 * What a turn draws: a block, or a run of tool calls folded into one row.
 * `tail`: the run is the last thing in the turn (so, in a turn still running,
 * where the work is now).
 */
export type Unit = { kind: 'block'; block: Block; plan?: PlanStep[] } | { kind: 'tools'; key: string; tools: Extract<Block, { kind: 'tool' }>[]; tail: boolean }

/** Two calls in a row are already a run: one row, the calls inside it. */
export const TOOL_FOLD_MIN = 2

const isSubagent = (name: string): boolean => name === 'Agent' || name === 'Task'

/**
 * A turn's blocks with each run of consecutive tool calls folded into one
 * unit. Subagent calls stay out (they carry their own progress), and thinking
 * that was withheld (no text, so no row) does not break a run.
 */
export function foldTools(blocks: Block[]): Unit[] {
  const out: Unit[] = []
  let run: Extract<Block, { kind: 'tool' }>[] = []
  const flush = (tail: boolean): void => {
    if (run.length >= TOOL_FOLD_MIN) out.push({ kind: 'tools', key: `fold:${run[0].tool.key}`, tools: run, tail })
    else for (const b of run) out.push({ kind: 'block', block: b })
    run = []
  }
  // Keep one plan per turn, in place as the agent revises its steps.
  let plan: Extract<Unit, { kind: 'block' }> | undefined
  for (const b of blocks) {
    const steps = b.kind === 'tool' ? planSteps(b.tool) : undefined
    if (steps) {
      if (!plan) {
        flush(false)
        plan = { kind: 'block', block: b }
        out.push(plan)
      }
      plan.plan = steps
      continue
    }
    if (b.kind === 'tool' && !isSubagent(b.tool.name)) {
      run.push(b)
      continue
    }
    if (b.kind === 'thinking' && !b.text) continue
    flush(false)
    out.push({ kind: 'block', block: b })
  }
  flush(true)
  return out
}

/**
 * The call a folded run shows on its row: the one running, or, in a turn
 * still going, the one it just made (the next has not been written yet).
 */
export function currentTool(tools: Extract<Block, { kind: 'tool' }>[], live: boolean): Extract<Block, { kind: 'tool' }> | null {
  return tools.find((b) => !b.tool.result) ?? (live ? tools[tools.length - 1] : null)
}

/** A tool's name as read: an MCP tool without its "mcp__server__" prefix. */
export const toolLabel = (name: string): string => name.replace(/^mcp__[^_]+(?:_[^_]+)*?__/, '')

/** What a folded run was made of, most used first: [name, how many]. */
export function toolTally(tools: Extract<Block, { kind: 'tool' }>[]): [string, number][] {
  const n = new Map<string, number>()
  for (const b of tools) n.set(toolLabel(b.tool.name), (n.get(toolLabel(b.tool.name)) ?? 0) + 1)
  return [...n].sort((a, b) => b[1] - a[1])
}

/**
 * A subagent's step ("Read: /a/long/path/file.ts") short enough for one line
 * of a strip: a path keeps its last two parts, where the name is.
 */
export function shortStep(step: string): string {
  const i = step.indexOf(': ')
  if (i < 0) return step
  const arg = step.slice(i + 2)
  if (!/^[~/][^\s]*$/.test(arg)) return step
  const parts = arg.split('/').filter(Boolean)
  return `${step.slice(0, i)} ${parts.length > 2 ? '…/' + parts.slice(-2).join('/') : arg}`
}

export interface Usage {
  requests: number
  input: number
  cacheWrite: number
  cacheRead: number
  output: number
  /** The prompt of the turn's last request: how large the conversation is now. */
  context: number
}

export interface Turn {
  key: string
  user: Extract<CliItem, { kind: 'user' }> | null
  blocks: Block[]
  usage: Usage | null
  durationMs: number | null
}

// Count older turns without allocating their blocks, usage and tool rows.
// A leading note or an answer before the first prompt has its own turn.
export function turnWindow(items: CliItem[], choices: ChoiceBlock[], limit: number): { turns: Turn[]; total: number } {
  let total = 0
  let start = 0
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i].kind !== 'user' && items[i].kind !== 'compact') continue
    if (++total === limit) start = i
  }
  if (choices.some((c) => c.after === null) || (items.length && items[0].kind !== 'user' && items[0].kind !== 'compact')) total++
  if (total <= limit) return { turns: buildTurns(items, choices), total }
  const recent = buildTurns(items.slice(start), choices.filter((c) => c.after !== null))
  return { turns: recent.slice(-limit), total }
}

/**
 * Items -> turns. Tool results attach to their call by id (a result whose
 * call is not on screen is dropped); usage sums per turn.
 */
export function buildTurns(items: CliItem[], choices: ChoiceBlock[] = []): Turn[] {
  const turns: Turn[] = []
  const tools = new Map<string, ToolRow>()
  let cur: Turn | null = null
  const open = (key: string): Turn => {
    const t: Turn = { key, user: null, blocks: [], usage: null, durationMs: null }
    turns.push(t)
    return t
  }
  const byAnchor = new Map<string | null, ChoiceBlock[]>()
  for (const choice of choices) {
    const list = byAnchor.get(choice.after) ?? []
    list.push(choice)
    byAnchor.set(choice.after, list)
  }
  const before = byAnchor.get(null)
  if (before) {
    cur = open(before[0].key)
    cur.blocks.push(...before)
  }
  for (const it of items) {
    if (!cur || it.kind === 'user' || it.kind === 'compact') cur = open(it.key)
    const t = cur
    switch (it.kind) {
      case 'answer': {
        // A live menu pick can precede the corresponding rollout record.
        const last = t.blocks.at(-1)
        if (last?.kind !== 'choice' || !last.replies.some((r) => r.question === it.question && r.answers.includes(it.answer))) {
          t.blocks.push({ kind: 'choice', key: it.key, after: null, replies: [{ question: it.question, answers: [it.answer] }] })
        }
        break
      }
      case 'user':
        t.user = it
        break
      case 'text':
        t.blocks.push({ kind: 'text', key: it.key, text: it.text })
        break
      case 'thinking':
        t.blocks.push({ kind: 'thinking', key: it.key, text: it.text })
        break
      case 'tool': {
        const row: ToolRow = { key: it.key, toolId: it.toolId, name: it.name, input: it.input, result: null }
        tools.set(it.toolId, row)
        t.blocks.push({ kind: 'tool', tool: row })
        break
      }
      case 'toolResult': {
        const row = tools.get(it.toolId)
        if (row) row.result = { text: it.text, isError: it.isError }
        if (row?.name === 'AskUserQuestion' && !it.isError && it.replies?.length) {
          const replies = it.replies
          // A local card may already have shown this answer before Claude
          // wrote the result. Match only choices for this invocation.
          const start = t.blocks.findIndex((b) => b.kind === 'tool' && b.tool === row)
          const shown = t.blocks.slice(Math.max(0, start)).some((b) => b.kind === 'choice' &&
            replies.every((r) => b.replies.some((a) => a.question === r.question && a.answers.join(', ') === r.answers.join(', '))))
          if (!shown) t.blocks.push({ kind: 'choice', key: it.key, after: row.key, replies })
        }
        break
      }
      case 'usage': {
        const u = t.usage ?? (t.usage = { requests: 0, input: 0, cacheWrite: 0, cacheRead: 0, output: 0, context: 0 })
        u.requests += 1
        // Every request sends the whole conversation again (read from the
        // cache), so the reads summed over a turn are the conversation times
        // the number of requests. The size of the last one is how full the
        // context is.
        u.context = it.input + it.cacheRead + it.cacheWrite
        u.input += it.input
        u.cacheWrite += it.cacheWrite
        u.cacheRead += it.cacheRead
        u.output += it.output
        break
      }
      case 'note':
        t.blocks.push({ kind: 'note', key: it.key, level: it.level, text: it.text })
        break
      case 'compact':
        t.blocks.push({ kind: 'compact', key: it.key, trigger: it.trigger, preTokens: it.preTokens })
        break
      case 'turnEnd':
        t.durationMs = it.durationMs
        break
    }
    const answers = byAnchor.get(it.key)
    if (answers) cur.blocks.push(...answers)
  }
  return turns
}

/** One line for a tool call: the argument a person recognises it by. */
export function toolSummary(name: string, input: unknown): string {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const pick = (...keys: string[]): string => {
    for (const k of keys) {
      const v = o[k]
      if (typeof v === 'string' && v.trim()) return v
    }
    return ''
  }
  const raw =
    name === 'Bash'
      ? pick('command')
      : pick('file_path', 'notebook_path', 'path', 'pattern', 'url', 'query', 'description', 'prompt', 'command', 'code')
  const line = raw.split('\n')[0]
  return line.length > 140 ? `${line.slice(0, 140)}…` : line
}

/** "12.3k" style token counts for the usage line. */
export function tokens(n: number): string {
  if (n < 1000) return String(n)
  if (n < 100_000) return `${(n / 1000).toFixed(1)}k`
  if (n < 1_000_000) return `${Math.round(n / 1000)}k`
  return `${(n / 1_000_000).toFixed(1)}M`
}

/**
 * What the composer sends: the text as the CLI should get it. Trailing
 * whitespace is noise; a lone "/" is not a command.
 */
export function outgoing(text: string): string | null {
  const t = text.replace(/\s+$/, '')
  if (!t.trim() || t.trim() === '/') return null
  return t
}

// ---- attachments -------------------------------------------------------------
//
// What the interactive CLI accepts (checked live against 2.1.330): an image
// as its file path pasted on its own (it becomes "[Image #N]"), any other
// file as an @-mention, quoted when the path has spaces.

/** Image types the CLI attaches as images when their path is pasted. */
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
const IMAGE_EXT = /\.(png|jpe?g|gif|webp)$/i

export function isImagePath(path: string): boolean {
  return IMAGE_EXT.test(path)
}

/** An @-mention the CLI reads into the turn: @path, or @"path" with spaces. */
export function mention(path: string): string {
  return /[\s"'\\]/.test(path) ? `@"${path.replace(/"/g, '\\"')}"` : `@${path}`
}

export interface Attachment {
  id: string
  name: string
  /** A file on disk (dropped, or saved by Rust for a paste). */
  path: string
  /** Sent as an image paste (else as an @-mention). */
  image: boolean
  /** data: URL for the composer thumbnail (images only). */
  preview?: string
  size?: number
}

/** The text and image paths to send for the composer's text + attachments. */
export function compose(text: string, atts: Attachment[]): { text: string; images: string[] } {
  const files = atts.filter((a) => !a.image).map((a) => mention(a.path))
  const body = [text.replace(/\s+$/, ''), ...files].filter((x) => x.trim()).join(' ')
  return { text: body, images: atts.filter((a) => a.image).map((a) => a.path) }
}

export type UserPart = { kind: 'text'; text: string } | { kind: 'file'; path: string; name: string }

/**
 * A user message as sent, for its bubble: the CLI's "[Image #N]" markers
 * dropped (the images are drawn as thumbnails) and @-mentions as file chips.
 */
export function userParts(text: string): UserPart[] {
  const clean = text.replace(/\[Image #\d+\]/g, '').replace(/[ \t]+$/gm, '')
  const parts: UserPart[] = []
  const re = /(^|\s)@(?:"((?:[^"\\]|\\.)+)"|([^\s"]+))/g
  let last = 0
  for (let m = re.exec(clean); m; m = re.exec(clean)) {
    const path = m[2] !== undefined ? m[2].replace(/\\"/g, '"') : m[3]
    // "@someone" in prose is not a file: a mention the CLI reads has a
    // path separator or an extension.
    if (!/[/.]/.test(path)) continue
    const start = m.index + m[1].length
    if (start > last) parts.push({ kind: 'text', text: clean.slice(last, start) })
    parts.push({ kind: 'file', path, name: path.split('/').filter(Boolean).pop() ?? path })
    last = re.lastIndex
  }
  if (last < clean.length) parts.push({ kind: 'text', text: clean.slice(last) })
  const out = parts.filter((p) => p.kind === 'file' || p.text.trim())
  if (out.length && out[0].kind === 'text') out[0] = { kind: 'text', text: out[0].text.replace(/^\s+/, '') }
  const end = out[out.length - 1]
  if (end?.kind === 'text') out[out.length - 1] = { kind: 'text', text: end.text.replace(/\s+$/, '') }
  return out
}

/** The transcript record a user item came from (its key is "<uuid>:<n>"). */
export function recordOf(itemKey: string): string {
  return itemKey.split(':')[0]
}

// ---- header ------------------------------------------------------------------

/** The model the last reply came from (the transcript's own record). */
export function lastModel(items: CliItem[]): string | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]
    if (it.kind === 'usage' && it.model && it.model !== '<synthetic>') return it.model
  }
  return null
}

/**
 * The modes the header offers, in the CLI's cycle order. "default" is what
 * the hooks call manual approval (2.1.330's flag spells it "manual").
 */
export const MODES = ['default', 'acceptEdits', 'plan', 'auto'] as const

/** A mode as the hooks report it, folded onto the picker's values. */
export function modeValue(m: string | null | undefined): string {
  if (!m || m === 'manual') return 'default'
  return m
}

// ---- questions ---------------------------------------------------------------

export function questionsOf(input: unknown): Question[] {
  const qs = (input as { questions?: unknown } | null)?.questions
  if (!Array.isArray(qs)) return []
  return qs
    .filter((q): q is Question => !!q && typeof (q as Question).question === 'string')
    .map((q) => ({ ...q, options: Array.isArray(q.options) ? q.options.filter((o) => o && typeof o.label === 'string') : [] }))
}

/**
 * The answers map for a question card: per question the picked labels (one,
 * or several for a multi-select) or the typed "other" text. Null while a
 * question has no answer yet.
 */
export function questionAnswers(
  qs: Question[],
  picked: Record<number, string[]>,
  other: Record<number, string>
): Record<string, string | string[]> | null {
  const out: Record<string, string | string[]> = {}
  for (let i = 0; i < qs.length; i++) {
    const typed = (other[i] ?? '').trim()
    const labels = picked[i] ?? []
    if (typed) out[qs[i].question] = qs[i].multiSelect ? [...labels, typed] : typed
    else if (labels.length) out[qs[i].question] = qs[i].multiSelect ? labels : labels[0]
    else return null
  }
  return out
}

// ---- the composer's queue ------------------------------------------------------

/**
 * Whether the next message typed during a turn can go now: the turn is over
 * and nothing waits on the person (a card, a menu, the terminal view). A
 * parked CLI is fine: the message resumes it.
 */
export function canSendQueued(s: CliState, sentFrom?: CliState | null): boolean {
  // Each state event creates a new snapshot. Redraws (including the local
  // echo and streaming text) cannot release a second message on the same one.
  if (s === sentFrom || s.dead || s.busy || s.queue || s.compacting) return false
  return !queuePaused(s) && (!!s.parked || s.ready)
}

export function queuePaused(s: CliState): boolean {
  return !!(s.waiting || s.menu || s.blocked || s.terminal || s.held || s.compacting)
}

// ---- tool code ---------------------------------------------------------------

/**
 * A line diff of an edit, " kept", "-removed", "+added" per line (an LCS
 * walk, as the headless chat's tool_code does). Past 800 lines a side it is
 * all removed then all added.
 */
export function lineDiff(before: string, after: string): string {
  const a = before ? before.split('\n') : []
  const b = after ? after.split('\n') : []
  const m = a.length
  const n = b.length
  if (m > 800 || n > 800) return [...a.map((l) => `-${l}`), ...b.map((l) => `+${l}`)].join('\n')
  const w = n + 1
  const dp = new Uint32Array((m + 1) * w)
  for (let i = m - 1; i >= 0; i--)
    for (let j = n - 1; j >= 0; j--)
      dp[i * w + j] = a[i] === b[j] ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1])
  const out: string[] = []
  let i = 0
  let j = 0
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push(` ${a[i]}`)
      i++
      j++
    } else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) out.push(`-${a[i++]}`)
    else out.push(`+${b[j++]}`)
  }
  while (i < m) out.push(`-${a[i++]}`)
  while (j < n) out.push(`+${b[j++]}`)
  return out.join('\n')
}

/** A Codex patch as diff lines: "*** Begin/End Patch" dropped, each file named once. */
export function patchBody(patch: string): string {
  return patch
    .split('\n')
    .filter((l) => !/^\*\*\* (Begin|End) Patch\s*$/.test(l))
    .map((l) => l.replace(/^\*\*\* (Update|Add|Delete) File: (.*)$/, (_m, how: string, file: string) => `@@ ${how.toLowerCase()} ${file}`))
    .join('\n')
    .trim()
}

/** The code a tool row shows: an edit's diff, a command, a file's content. */
export function toolCode(name: string, input: unknown): { code: string; diff: boolean; path: string | null } | null {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const str = (k: string, from: Record<string, unknown> = o): string => (typeof from[k] === 'string' ? (from[k] as string) : '')
  const path = str('file_path') || str('notebook_path') || null
  switch (name) {
    case 'Edit':
      if ('old_string' in o) return { code: lineDiff(str('old_string'), str('new_string')), diff: true, path }
      // Codex's apply_patch: the patch is the diff already, minus its envelope.
      return str('patch') ? { code: patchBody(str('patch')), diff: true, path } : null
    case 'MultiEdit': {
      const edits = Array.isArray(o.edits) ? (o.edits as Record<string, unknown>[]) : []
      const body = edits.map((e) => lineDiff(str('old_string', e), str('new_string', e))).join('\n')
      return body ? { code: body, diff: true, path } : null
    }
    case 'Write':
      return str('content') ? { code: str('content'), diff: false, path } : null
    case 'NotebookEdit':
      return str('new_source') ? { code: str('new_source'), diff: false, path } : null
    case 'Bash':
      return str('command') ? { code: str('command'), diff: false, path: null } : null
    // A Codex script riven could not read as one command (what it runs is
    // worked out as it runs): the script itself.
    case 'exec':
    case 'code':
      return str('code') ? { code: str('code'), diff: false, path: null } : null
    default:
      return null
  }
}

// A tool can outlive newer calls. Only its own result closes it.
export function toolActivity(items: CliItem[], start: number): { detail: string; calls: number } {
  const finished = new Set<string>()
  let calls = 0
  let detail = ''
  for (let i = items.length - 1; i >= start; i--) {
    const item = items[i]
    if (item.kind === 'user' || item.kind === 'turnEnd') break
    if (item.kind === 'toolResult') finished.add(item.toolId)
    if (item.kind === 'tool') {
      calls++
      if (!detail && !finished.has(item.toolId)) {
        detail = [toolLabel(item.name), toolSummary(item.name, item.input)].filter(Boolean).join(' · ')
      }
    }
  }
  return { detail, calls }
}
