import { type MutableRefObject, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import { ChevronDown, MessageSquare } from 'lucide-react'
import { StatusIcon } from '@/components/ui/status-icon'
import { backgroundCommands, rosterPatch } from '../../lib/cliChatLive'
import type { DockviewPanelApi } from 'dockview-core'
import TerminalPane from '../../components/TerminalPane'
import { DoneRing } from '../../components/DoneRing'
import { useT } from '../../i18n'
import { pathOf, loadPaneState, setPaneState } from '../../state/session'
import { claudeConfigDirFor, getSettings } from '../../state/settings'
import { toolActivity, turnWindow, shortStep, withPending, canSendQueued, initialModel, lastModel, MODES, modeValue, reduce, type AgentProgress, type Attachment, type CliEvent, type ChoiceBlock, type QuestionReply, type SentDraft, type Turn } from '../../lib/cliChat'
import { TurnView } from './clichat/TurnView'
import { BlockedNotice, MenuCard, PermissionCard, QuestionCard } from './clichat/Cards'
import Composer, { type ComposerHandle, type Outgoing } from './clichat/Composer'
import { CODEX_MODES, MODE_KEY, CliControls } from './clichat/Header'
import { useClaudeCatalog } from '../../state/modelCatalog'
import { codexModelLabel, modelLabel, modelsFor, pinnedModels } from '../../lib/models'
import SessionPicker from './clichat/SessionPicker'
import { getAgentStatus, resolveAgent, setAgentStatus, useAgents, type AgentController } from '../../state/agents'
import { markPaneSeen, rosterFor, useRoster, type RosterEntry } from '../../state/roster'
import { cliLive, registerCliChatAgent } from '../../state/cliChats'
import { useDelegations, delegationsOf } from '../../state/delegations'
import { useAskUser } from '../../state/askUser'
import { useUI } from '../../state/ui'
import { mentionHandle, parseMentions } from '../../lib/mention'
import { setDelegator, takeInitialText } from '../registry'
import { useRetainedValue, usePanelVisible } from '../RetainedPanel'
import AskInline from './AskInline'
import { McpCard, ModelCard } from './chatkit/Cards'
import { modelCommand, nativeCommand } from './chatkit/slash'
import { AgentsStrip, QueueStrip, WorkStrip, useTicker, type LiveAgent } from './chatkit/Strips'
import { fmtDur } from './chatkit/format'
import { useDrainedText } from '../../lib/textDrain'
import Markdown from '../../components/Markdown'
import '../../styles/cli-chat.css'
import { CliNote } from './clichat/Note'

// The CLI chat: the REAL interactive `claude` or `codex`, run by Rust in a
// hidden pty (services/clichat), drawn as a chat from its transcript. A chat
// pane whose pane state says engine 'cli' is drawn by this (Workbench); the
// headless ChatPanel stays for the panes made before. Questions, plan
// approval, Codex's approvals and the trust dialogs are answered from cards
// here; anything else in the terminal view, which shows the same pty.

export interface CliChatParams {
  chatKey: string
  assistant?: {
    first?: Pick<Outgoing, 'text' | 'images'>
    context: () => string
    send: MutableRefObject<((text: string, images: string[]) => void) | null>
  }
  sessionId?: string
  /** A name given by whoever opened the pane (an agent group member). */
  pinnedTitle?: string
  agent?: string
  /** The root folder this chat runs in; omitted = the workspace's own folder. */
  root?: string
}

const NO_AGENTS: Record<string, AgentProgress> = {}

// Reuse the composer thumbnails until the transcript owns this message.
function previewsOf(atts: Attachment[]): string[] {
  return atts.flatMap((a) => a.image && a.preview ? [a.preview] : [])
}

/** Typed while a turn ran: sent when the turn ends, or pushed in now. */
interface Queued {
  id: string
  text: string
  images: string[]
  raw: string
  atts: Attachment[]
}

// Turns drawn at once; older ones on scrolling up ("load earlier").
const WINDOW_STEP = 50
// "Working" says how long it has been quiet past this (see the chat pane's
// running foot): long silence inside one tool is normal, but worth seeing.
const QUIET_MS = 90_000
/** A finished turn whose reply never reaches the transcript: its preview goes after this. */
const UNLANDED_SETTLE_MS = 5_000

// Only a turn with an Agent/Task call needs the agents map: every other turn
// keeps a constant prop, so progress ticks do not re-render the transcript.
function agentsFor(turn: Turn, agents: Record<string, AgentProgress>): Record<string, AgentProgress> {
  return turn.blocks.some((b) => b.kind === 'tool' && agents[b.tool.toolId]) ? agents : NO_AGENTS
}

export default function CliChatPanel({
  workspace,
  params,
  api
}: {
  workspace: string
  params: CliChatParams
  api?: DockviewPanelApi
}): JSX.Element {
  const t = useT()
  const key = params.chatKey
  const [model, dispatch] = useReducer(reduce, undefined, initialModel)
  const [error, setError] = useState<string | null>(null)
  const [epoch, setEpoch] = useState(0) // bumped by "restart"
  const [sessionsOpen, setSessionsOpen] = useState(false)
  const pane0 = useMemo(() => loadPaneState(workspace, key), [workspace, key])
  // Which CLI runs here (pane state, set when the pane was made).
  const cli: 'claude' | 'codex' = pane0.cli === 'codex' ? 'codex' : 'claude'
  // The model and mode the terminal `claude` uses here, from its own settings
  // files. A chat starts with none of its own, so the CLI picks the same values
  // itself; the view shows them until the person picks one for this pane.
  const [cliDef, setCliDef] = useState<{ model: string | null; permissionMode: string | null } | null>(null)
  const [pickedModel, setPickedModel] = useState<string | undefined>(pane0.model || undefined)
  const [pickedMode, setPickedMode] = useState<string | undefined>(pane0.mode || undefined)
  useEffect(() => {
    if (cli === 'codex') return
    let live = true
    window.api.cliChat
      .defaults(params.root ?? pathOf(workspace))
      .then((d) => live && setCliDef(d))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [cli, workspace, params.root, epoch])
  const scrollRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<ComposerHandle>(null)
  const atBottom = useRef(true)
  // Read once: a chat's CLI keeps the folder it started in, whatever root is active later.
  const cwd = params.root ?? pathOf(workspace)
  const configDir = claudeConfigDirFor(workspace)
  const { state } = model
  const pending = useAskUser((s) => s.pending.some((r) => r.chatKey === key && !r.expired))
  const activity = rosterPatch(state, pending || !!model.questions.length || !!model.permissions.length)
  const waiting = !!activity.attention
  const question = model.questions[0]
  const permission = model.permissions[0]
  const menu = state.menu
  const promptId = question ? 'q:' + question.id : permission ? 'p:' + permission.id
    : menu ? 'm:' + JSON.stringify([menu.title, menu.options]) : null
  const [replies, setReplies] = useState<ChoiceBlock[]>([])
  const tools = useMemo(() => toolActivity(model.items, model.activityStart), [model.items, model.activityStart])
  // What the view shows: the pane's own pick, else what the CLI will use.
  const shownModel = pickedModel ?? (cli === 'claude' ? cliDef?.model : null) ?? 'default'
  const shownMode = pickedMode ?? (cli === 'claude' ? cliDef?.permissionMode : null) ?? (cli === 'codex' ? 'cliDefault' : 'default')

  const remember = useCallback(
    (sessionId: string) => {
      // Remembered so a restart of riven resumes this conversation.
      setPaneState(workspace, key, { session: sessionId })
      if (params.sessionId !== sessionId) api?.updateParameters({ ...params, sessionId })
    },
    [workspace, key, api, params]
  )

  // Settings > AI, read at each launch (a restart picks up a change), as the
  // chat pane does: the global prompt with a group member's persona appended
  // (a system prompt, never a chat turn), riven's tools switched off, the
  // built-ins held back from the allow list, a custom agent (.claude/agents) and the workspace's account profile.
  const opts = (extra: { resume?: string; fork?: boolean } = {}): Parameters<typeof window.api.cliChat.start>[1] => {
    const st = getSettings()
    const persona = (pane0.persona ?? '').trim()
    return {
      cwd,
      configDir,
      // Only a pick made in this pane is named; otherwise the CLI reads its own settings.
      model: pickedModel && pickedModel !== 'default' ? pickedModel : undefined,
      permissionMode: pickedMode,
      mcpDisabled: st.mcpDisabledTools,
      toolsDenied: st.deniedTools,
      globalPrompt: persona ? [st.globalPrompt?.trim(), persona].filter(Boolean).join('\n\n') : st.globalPrompt,
      agent: params.agent || pane0.agent || undefined,
      cli,
      parkAfterSecs: params.assistant ? 300 : undefined,
      ...extra
    }
  }

  const firstRequest = useRef(params.assistant?.first)
  // Events first, then start: nothing the session says on start is missed.
  // An existing session (page reload) is reattached, not restarted.
  useEffect(() => {
    const off = window.api.cliChat.onEvent((e) => {
      if (e.key === key) dispatch(e as unknown as CliEvent)
    })
    const resume = loadPaneState(workspace, key).session ?? params.sessionId
    started.current = false
    window.api.cliChat
      .start(key, opts({ resume: resume ?? undefined }))
      .then((r) => {
        setError(null)
        if (r.sessionId) remember(r.sessionId)
        started.current = true
        // The message the pane was opened with (addChat), then anything an
        // agent or a job sent before the session was up. Rust queues them
        // until the CLI is ready.
        const initial = takeInitialText(key)
        const first = firstRequest.current ?? (initial ? { text: initial, images: [] } : null)
        if (firstRequest.current?.text && !firstRequest.current.text.startsWith('/')) {
          dispatch({ key, kind: 'sent', id: crypto.randomUUID(), text: firstRequest.current.text })
        }
        firstRequest.current = undefined
        for (const m of [...(first ? [first] : []), ...pendingSends.current.splice(0)])
          sendToCli(m.text, m.images)
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
    return off
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, workspace, epoch])

  // The session's name (/rename, else the CLI's own) on the tab. A pinned
  // name (an agent group member, a tab renamed by hand: registry.setChatTitle)
  // stays in front of it, as in the chat pane: "member · group · title".
  const pinned = params.pinnedTitle || pane0.title || ''
  useEffect(() => {
    const pin = loadPaneState(workspace, key).title || params.pinnedTitle || ''
    const next = pin && model.title ? `${pin} · ${model.title}` : pin || model.title
    if (api && next && api.title !== next) api.setTitle(next)
    useAgents.getState().bump()
  }, [model.title, api, workspace, key, params.pinnedTitle])

  // This pane as a delegatable agent (riven_agents, riven_ask_agent(s), agent
  // groups, pipelines, scheduled jobs, a phone). Busy and the answers come
  // from state/cliChats, which follows the session even while this panel is
  // unmounted.
  const started = useRef(false)
  const pendingSends = useRef<Array<{ text: string; images: string[] }>>([])
  const sendToCli = (text: string, images: string[] = [], steer = false): void => {
    if (params.assistant && !text.trimStart().startsWith('/')) {
      const context = params.assistant.context()
      if (cli === 'claude') window.api.cliChat.context(key, context)
      else text = text + '\n\n' + context
    }
    if (steer) window.api.cliChat.steer(key, text, images)
    else window.api.cliChat.send(key, text, images)
  }
  const sendRef = useRef<(text: string, images?: string[], draft?: SentDraft) => void>(() => {})
  sendRef.current = (text: string, images: string[] = [], draft?: SentDraft): void => {
    if (!text.trim() && images.length === 0) return
    // On screen now; the transcript's copy takes its place when it lands. Not
    // a slash command: that is drawn as what it did, if anything.
    const previews = previewsOf(draft?.atts ?? [])
    if (previews.length || (text.trim() && !text.trimStart().startsWith('/'))) {
      dispatch({ key, kind: 'sent', id: crypto.randomUUID(), text, previews, draft: cli === 'claude' ? draft : undefined })
    }
    if (!started.current) {
      pendingSends.current.push({ text, images })
      return
    }
    // The CLI exited: a message brings it back, resuming the conversation.
    if (cliLive(key)?.dead) {
      pendingSends.current.push({ text, images })
      restart()
      return
    }
    atBottom.current = true
    sendToCli(text, images)
  }
  const fallbackTitle = cli === 'codex' ? 'Codex' : 'Claude Code'
  const titleRef = useRef(pinned || fallbackTitle)
  useEffect(() => {
    titleRef.current = api?.title || pinned || fallbackTitle
  })
  useEffect(() => {
    const assistant = params.assistant
    if (assistant) {
      // A private assistant only takes requests from its owner.
      assistant.send.current = (text, images) => sendRef.current(text, images)
      return () => { assistant.send.current = null }
    }
    return registerCliChatAgent({
      chatKey: key,
      workspace,
      getTitle: () => api?.title || titleRef.current,
      setTitle: (title) => {
        titleRef.current = title
      },
      send: (text) => sendRef.current(text),
      attach: (text) => composerRef.current?.append(text),
      codex: cli === 'codex',
      configDir,
      // A paired phone (state/remote): the header's own pickers.
      remote: {
        info: () => remoteRef.current.info(),
        setModel: (m) => remoteRef.current.setModel(m),
        setMode: (m) => remoteRef.current.setMode(m),
        stop: () => remoteRef.current.stop()
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, workspace, configDir, cli, params.assistant])

  // The id moves on a fork, and after a restart that started a new one.
  useEffect(() => {
    if (state.sessionId && state.sessionId !== loadPaneState(workspace, key).session) remember(state.sessionId)
  }, [state.sessionId, workspace, key, remember])

  const [limit, setLimit] = useState(WINDOW_STEP)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const { turns, total } = useMemo(() => turnWindow(withPending(model), replies, limit), [model.items, model.pending, replies, limit])
  const usedModel = useMemo(() => lastModel(model.items), [model.items])
  const hiddenText = useMemo(() => new Set(model.previewHides), [model.previewHides])

  function recordChoice(rows: QuestionReply[]): void {
    const after = model.items.at(-1)?.key ?? null
    const choice: ChoiceBlock = { kind: 'choice', key: crypto.randomUUID(), after, replies: rows }
    setReplies((prev) => [...prev.slice(-39), choice])
  }

  // Follow the conversation unless the person scrolled up to read.
  const [pinnedBottom, setPinnedBottom] = useState(true)
  const followBottom = useCallback((): void => {
    const el = scrollRef.current
    if (el && atBottom.current) el.scrollTop = el.scrollHeight
  }, [])
  // The reply in flight: streamed text drawn out toward the transcript's text (the tail of the last turn).
  const livePreview = model.preview ? (
    <LivePreview
      text={model.preview}
      final={!state.busy}
      landed={model.previewHides.length > 0}
      onGrow={followBottom}
      onSettled={() => dispatch({ key, kind: 'settle' })}
    />
  ) : null
  // Where the conversation was when it went out of sight, put back when it
  // returns. A scroller that is not displayed (another tab or workspace in
  // front, the terminal view) comes back at the top, and the scroll event
  // that reports it would read as "the person scrolled up": the pane then
  // sat at the first turn and stopped following.
  const lastTop = useRef(0)
  const away = useRef<{ bottom: boolean; top: number } | null>(null)
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      if (el.clientHeight === 0) {
        away.current ??= { bottom: atBottom.current, top: lastTop.current }
        return
      }
      const was = away.current
      away.current = null
      if (was) atBottom.current = was.bottom
      if (atBottom.current) el.scrollTop = el.scrollHeight
      else if (was) el.scrollTop = was.top
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Only the recent turns are drawn (a long transcript is thousands of DOM
  // nodes); scrolling to the top shows more. Frozen while the pane is hidden:
  // a background agent's updates are drawn when it is shown again.
  const visible = usePanelVisible(api)
  const shown = useRetainedValue(turns, visible)
  // Commit the new scroll position before painting. In particular, Codex
  // replaces its terminal preview with Markdown of a different height.
  useLayoutEffect(() => {
    if (visible) followBottom()
  }, [shown, visible, model.preview, model.previewHides, model.notices, model.permissions, model.questions, state.busy, state.menu, followBottom])

  const toggleTerminal = (): void => window.api.cliChat.terminal(key, !state.terminal)
  const toTerminal = (): void => {
    if (!state.terminal) window.api.cliChat.terminal(key, true)
  }

  // ---- typed while a turn runs -------------------------------------------------
  //
  // Held here and sent when the turn ends, one per turn, in order (the chat
  // pane's queue): a turn halfway through a migration is not cut short
  // because the next instruction was typed early. "Send now" (or Cmd/Ctrl+
  // Enter) pushes one into the running turn instead: typed into the CLI and
  // its own send-now key (services/clichat steer).
  const [queue, setQueueState] = useState<Queued[]>([])
  const queueRef = useRef<Queued[]>([])
  const setQueue = (next: Queued[]): void => {
    queueRef.current = next
    setQueueState(next)
  }
  const lastDrain = useRef(0)
  const [, poke] = useState(0)
  useEffect(() => {
    // Once the CLI acknowledged the last send, even a very short turn
    // can hand off immediately. The timeout only covers the pre-ack gap.
    if (state.busy) lastDrain.current = 0
    if (!queueRef.current.length || !started.current || waiting || !canSendQueued(state)) return
    // The last one has not shown up as a turn yet (the CLI's busy state is
    // an event away): look again in a moment.
    const wait = 1500 - (Date.now() - lastDrain.current)
    if (wait > 0) {
      const id = setTimeout(() => poke((n) => n + 1), wait)
      return () => clearTimeout(id)
    }
    const [next, ...rest] = queueRef.current
    setQueue(rest)
    lastDrain.current = Date.now()
    sendRef.current(next.text, next.images, next)
    return undefined
  })
  const steer = (q: Queued): void => {
    setQueue(queueRef.current.filter((x) => x.id !== q.id))
    atBottom.current = true
    if (!state.busy) return sendRef.current(q.text, q.images, q)
    // On screen at once, like any message: it lands in the transcript when the CLI takes it.
    const previews = previewsOf(q.atts)
    if (q.text.trim() || previews.length) dispatch({ key, kind: 'sent', id: q.id, text: q.text, previews })
    sendToCli(q.text, q.images, true)
  }
  const editQueued = (id: string): void => {
    const q = queueRef.current.find((x) => x.id === id)
    if (!q) return
    setQueue(queueRef.current.filter((x) => x.id !== id))
    composerRef.current?.load(q.raw, q.atts)
  }
  // The local echo appears before the CLI reports busy. Esc must also work
  // while start() is pending and while Rust waits for the input box.
  const canInterrupt = state.busy || !!state.queue || !!model.pending.length || !!firstRequest.current
  const stop = (local = true): void => {
    if (local && model.recoverable && !state.terminal && !promptId) {
      composerRef.current?.restore(model.recoverable.raw, model.recoverable.atts)
    }
    setQueue([])
    firstRequest.current = undefined
    pendingSends.current.length = 0
    if (!started.current) takeInitialText(key)
    // A message cancelled before launch has no backend turnDone event.
    dispatch({ key, kind: 'turnDone', interrupted: true, reply: '', error: null })
    if (started.current || state.busy || state.queue) window.api.cliChat.interrupt(key)
  }

  // ---- riven's own commands and @mentions ---------------------------------------
  const [cards, setCards] = useState<Array<{ id: string; kind: 'mcp' | 'model' }>>([])
  const [notes, setNotes] = useState<Array<{ id: string; text: string }>>([])
  const [localError, setLocalError] = useState<string | null>(null)
  const dismissCard = (id: string): void => {
    setCards((c) => c.filter((x) => x.id !== id))
    setTimeout(() => composerRef.current?.focus(), 0)
  }
  // /model is never typed into the CLI (it would save the person's global
  // default), /resume is the session list, /config Settings, /mcp riven's
  // card (Claude's MCP servers; Codex's /mcp is its own).
  const native = cli === 'codex' ? ['resume', 'model', 'config'] : ['resume', 'mcp', 'model', 'config']
  const runNative = (cmd: string): void => {
    if (cmd === 'config') useUI.getState().openSettings('ai')
    else if (cmd === 'resume') setSessionsOpen(true)
    else setCards((c) => [...c, { id: `${cmd}-${Date.now()}`, kind: cmd as 'mcp' | 'model' }])
  }
  const sendToPane = (target: RosterEntry, body: string): boolean => {
    if (target.kind === 'terminal') {
      window.api.pty.write(target.id, body + '\r')
      return true
    }
    const ctl = resolveAgent(target.id, key, workspace)
    if (ctl) {
      ctl.send(body)
      return true
    }
    setLocalError(t('chat.mentionUnreachable', { name: mentionHandle(target.title) }))
    return false
  }
  // "@teammate message": to that agent pane, not this conversation. A busy
  // one would read it as an answer to whatever it is asking: confirm first.
  const delegateMentions = (text: string): boolean => {
    const parsed = parseMentions(text, rosterFor(workspace).filter((a) => a.id !== key))
    if (!parsed) return false
    const { targets, body } = parsed
    const deliver = (): void => {
      const sent = targets.filter((tgt) => sendToPane(tgt, body)).map((tgt) => mentionHandle(tgt.title))
      if (sent.length)
        setNotes((n) => [...n.slice(-19), { id: crypto.randomUUID(), text: t('clichat.mentionSent', { names: sent.join(', '), text: body }) }])
    }
    const running = targets.filter((x) => x.busy)
    if (running.length === 0) {
      deliver()
      return true
    }
    useAskUser.getState().enqueue({
      id: Math.random().toString(36).slice(2),
      chatKey: key,
      question: t('chat.mentionBusyConfirm', { names: running.map((x) => mentionHandle(x.title)).join(', ') }),
      options: [t('common.send'), t('common.cancel')],
      resolve: (choice) => {
        if (choice === t('common.send')) deliver()
      }
    })
    return true
  }

  const submit = (msg: Outgoing, now: boolean): void => {
    setLocalError(null)
    const cmd = msg.atts.length === 0 ? nativeCommand(msg.text, native) : null
    if (cmd) return runNative(cmd)
    // "/model <name>": the header's pick (a restart), never the CLI's own.
    const asked = msg.atts.length === 0 ? modelCommand(msg.text) : undefined
    if (asked !== undefined) {
      const hit = asked && models.find((m) => m === asked || m.toLowerCase() === asked.toLowerCase())
      if (hit) return pickModel(hit)
      return runNative('model')
    }
    if (msg.atts.length === 0 && delegateMentions(msg.text)) return
    const q: Queued = { id: crypto.randomUUID(), text: msg.text, images: msg.images, raw: msg.raw, atts: msg.atts }
    if (now && state.busy) return steer(q)
    if (state.busy || queueRef.current.length > 0) return setQueue([...queueRef.current, q])
    sendRef.current(q.text, q.images, q)
  }

  const restart = (): void => {
    setReplies([])
    dispatch({ key, kind: 'items', reset: true, items: [] })
    setEpoch((n) => n + 1)
  }

  const openSession = (resume: string | undefined, fork = false): void => {
    setSessionsOpen(false)
    window.api.cliChat
      .restart(key, opts({ resume, fork }))
      .then((r) => {
        setReplies([])
        setError(null)
        if (r.sessionId) remember(r.sessionId)
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }

  const pickModel = (m: string): void => {
    setPickedModel(m)
    setPaneState(workspace, key, { model: m })
    window.api.cliChat.reconfigure(key, m === 'default' ? '' : m, null)
  }
  const pickMode = (m: string): void => {
    const mode = m === 'cliDefault' ? undefined : m
    setPickedMode(mode)
    setPaneState(workspace, key, { mode })
    window.api.cliChat.reconfigure(key, null, mode ?? '')
  }

  // A finished turn is acknowledged only by touching the pane (a click or a
  // key in it), as in the chat pane: a completion nobody looked at stays on
  // the rail and the tab.
  const ackDone = useCallback((): void => {
    if (getAgentStatus(key) === 'done') setAgentStatus(key, 'idle')
    markPaneSeen(key)
  }, [key])

  // What the phone sees and changes: the same choices as the header.
  const catalog = useClaudeCatalog(cli === 'codex' ? null : configDir)
  const models = cli === 'codex' ? modelsFor('codex') : [...modelsFor('claude'), ...pinnedModels(catalog).map((p) => p.value)]
  const labelOf = (v: string): string => (cli === 'codex' ? codexModelLabel(v) : modelLabel(v, catalog))
  const remoteRef = useRef<NonNullable<AgentController['remote']>>(null!)
  remoteRef.current = {
    info: () => ({
      cli,
      model: shownModel,
      mode: cli === 'codex' ? shownMode : modeValue(state.mode ?? shownMode),
      models: models.map((v) => ({ value: v, label: labelOf(v) })),
      modes: (cli === 'codex' ? CODEX_MODES : MODES).map((m) => ({ value: m, label: t(MODE_KEY[m]) }))
    }),
    setModel: pickModel,
    setMode: pickMode,
    stop: () => stop(false)
  }

  // A running turn is the "delegator": teammates it spawns open beside this
  // pane, not wherever the dock focus is. Its start is what "working" counts
  // from.
  const turnStart = useRef(0)
  useEffect(() => {
    turnStart.current = state.busy ? Date.now() : 0
    if (state.busy && !params.assistant) setDelegator(key)
  }, [state.busy, key, params.assistant])

  // The caret goes to the composer when the pane becomes the active one,
  // unless something inside it already has focus (a selection, a card).
  const rootRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const focus = (): void => {
      if ((api && !api.isActive) || (state.terminal && !state.dead)) return
      const root = rootRef.current
      if (!root?.getClientRects().length) return
      const active = root.ownerDocument.activeElement
      const prompt = root.querySelector<HTMLElement>('.cli-response [data-response]')
      if (active && root.contains(active) && (!prompt || prompt.contains(active))) return
      if (prompt) prompt.focus({ preventScroll: true })
      else composerRef.current?.focus()
    }
    // A background pane must never take focus from another editor or dialog.
    const focusIfFree = (): void => {
      const root = rootRef.current
      const active = root?.ownerDocument.activeElement
      if (root && (!active || active === root.ownerDocument.body || root.contains(active))) focus()
    }
    const first = setTimeout(focusIfFree, 30)
    if (promptId) window.addEventListener('focus', focusIfFree)
    const d = api?.onDidActiveChange((e) => {
      if (e.isActive) setTimeout(focus, 0)
    })
    return () => {
      clearTimeout(first)
      window.removeEventListener('focus', focusIfFree)
      d?.dispose()
    }
  }, [api, state.terminal, state.dead, promptId])

  // The finished-turn ring, until the person touches the pane (as the chat
  // pane draws it; the roster remembers it across an unmount).
  useAgents((s) => s.version)
  const paneStatus = getAgentStatus(key)
  const rosterDone = useRoster((s) => !!s.live[key]?.done)
  const [dragOver, setDragOver] = useState(false)

  // Work going on elsewhere: background commands, delegated agents,
  // subagents still running.
  const delegations = useDelegations((s) => delegationsOf(s, key))
  const bgSince = useRef(new Map<string, number>())
  // When each subagent was first seen running, for the strip's clock.
  const agentSince = useRef(new Map<string, number>())
  const bg = backgroundCommands(state.background ?? [], Object.values(model.agents))
    .map((b) => {
      if (!bgSince.current.has(b.id)) bgSince.current.set(b.id, Date.now())
      return { id: b.id, label: b.description || b.type || b.id }
    })
  const liveAgents: LiveAgent[] = Object.values(model.agents)
    .filter((a) => !a.done)
    .map((a) => {
      if (!agentSince.current.has(a.toolId)) agentSince.current.set(a.toolId, Date.now())
      const last = (a.steps ?? [])[(a.steps ?? []).length - 1]
      return {
        id: a.toolId,
        label: a.description || a.agentType,
        steps: a.tools,
        step: last ? shortStep(last) : undefined,
        since: agentSince.current.get(a.toolId)
      }
    })

  const lastNotice = model.notices[model.notices.length - 1]
  const inTerminal = state.terminal && !state.dead
  // 'output': what a Codex slash command printed (/status, /mcp). It is on
  // the CLI's screen only, never in the transcript, so it is shown as a note
  // until the next message, and for longer than a passing warning. 'quiet':
  // a command that left nothing the chat can show (it drew a screen of the
  // TUI, or only changed a setting).
  const showNotice =
    lastNotice &&
    (lastNotice.level === 'output' || lastNotice.level === 'quiet'
      ? Date.now() - lastNotice.at < 600_000 && !state.busy
      : lastNotice.level === 'switched'
        ? Date.now() - lastNotice.at < 600_000
        : (lastNotice.level === 'error' || lastNotice.level === 'update' || lastNotice.level === 'unsent') && Date.now() - lastNotice.at < 60_000)

  return (
    <div
      ref={rootRef}
      className={`chat-panel cli-chat${activity.busy ? ' busy' : ''}${dragOver ? ' drop-active' : ''}`}
      onPointerDownCapture={() => {
        if (api && !api.isActive) api.setActive()
        ackDone()
      }}
      onKeyDownCapture={ackDone}
      onKeyDown={(e) => {
        if (!promptId && !e.defaultPrevented && !e.nativeEvent.isComposing && e.key === 'Escape' && !state.terminal &&
            (canInterrupt || pendingSends.current.length || queueRef.current.length)) {
          e.preventDefault()
          stop()
        }
      }}
      onDragOver={(e) => {
        if (promptId || state.terminal || !(e.dataTransfer.types.includes('Files') || e.dataTransfer.types.includes('text/plain'))) return
        e.preventDefault()
        if (!dragOver) setDragOver(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false)
      }}
      onDrop={(e) => {
        setDragOver(false)
        if (!promptId && !state.terminal) composerRef.current?.drop(e)
      }}
    >
      {api && paneStatus !== 'busy' && (paneStatus === 'done' || rosterDone) && <DoneRing api={api} />}
      {sessionsOpen && (
        <SessionPicker
          chatKey={key}
          cli={cli}
          cwd={cwd}
          configDir={configDir}
          current={state.sessionId}
          onOpen={(id, fork) => openSession(id, fork)}
          onNew={() => openSession(undefined)}
          onClose={() => setSessionsOpen(false)}
        />
      )}

      {inTerminal && (
        <div className="cli-chat-term">
          {/* The same pty, attached by its key: whatever the chat view cannot
              draw is answered here. */}
          <TerminalPane panelApi={api} onWrite={window.api.cliChat.keys} sessionKey={key} cwd={cwd} configDir={configDir} />
          <button
            type="button"
            className="cli-chat-return"
            title={t('clichat.showChat')}
            aria-label={t('clichat.showChat')}
            onClick={toggleTerminal}
          >
            <MessageSquare size={15} />
          </button>
        </div>
      )}
      {/* Kept while the terminal view is up: what was typed in the box, the
          queue and the reading position are still there on the way back. */}
      <div className={promptId ? 'cli-chat-body responding' : 'cli-chat-body'} hidden={inTerminal}>
        <div className="cli-chat-view">
          <div
            className="chat-scroll cli-chat-scroll"
            ref={scrollRef}
            onScroll={(e) => {
              const el = e.currentTarget
              // Not displayed, or just back and not yet put where it was.
              if (away.current || el.clientHeight === 0) return
              lastTop.current = el.scrollTop
              const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40
              atBottom.current = bottom
              if (bottom !== pinnedBottom) setPinnedBottom(bottom)
              // Drop expanded history once back at the latest reply. Don't
              // collapse short pages that still fit in the viewport.
              if (bottom && el.scrollTop > 60 && limit > WINDOW_STEP) setLimit(WINDOW_STEP)
              // Near the top: draw older turns, keeping the reading position.
              if (el.scrollTop < 60 && limit < total) {
                const prev = el.scrollHeight
                setLimit((n) => Math.min(total, n + WINDOW_STEP))
                requestAnimationFrame(() => {
                  const cur = scrollRef.current
                  if (cur) cur.scrollTop += cur.scrollHeight - prev
                })
              }
            }}
          >
            {limit < total && (
              <button className="chat-loadmore" onClick={() => setLimit((n) => Math.min(total, n + WINDOW_STEP))}>
                {t('chat.loadEarlier', { n: total - limit })}
              </button>
            )}
            {!params.assistant && turns.length === 0 && !model.preview && <div className="cli-chat-empty">{t('clichat.empty', { cli })}</div>}
            {shown.map((turn, i) => (
              <TurnView
                key={turn.key}
                chatKey={key}
                sessionId={state.sessionId}
                turn={turn}
                agents={agentsFor(turn, model.agents)}
                hidden={hiddenText}
                // The reply in flight lives at the end of the last turn, where its
                // transcript text goes: the swap is the same spot, not a second block.
                tail={i === shown.length - 1 && model.preview ? livePreview : undefined}
                live={i === shown.length - 1 && activity.busy}
              />
            ))}
            {!shown.length && model.preview && <div className="chat-turn assistant cli-chat-assistant">{livePreview}</div>}
            {cards.map((c) =>
              c.kind === 'mcp' ? (
                <McpCard key={c.id} cwd={cwd} configDir={configDir} onDismiss={() => dismissCard(c.id)} />
              ) : (
                <ModelCard
                  key={c.id}
                  models={models}
                  label={labelOf}
                  current={shownModel}
                  onPick={(m) => {
                    pickModel(m)
                    dismissCard(c.id)
                  }}
                  onDismiss={() => dismissCard(c.id)}
                />
              )
            )}
            {!promptId && (state.blocked || (state.held && !state.busy && (queue.length > 0 || !!state.queue))) && (
              <BlockedNotice blocked={state.blocked ?? 'held'} screen={state.screen} onTerminal={toTerminal} />
            )}
            {/* The in-app confirm prompt, raised by this pane's own DB or group action. */}
            <AskInline chatKey={key} onChoice={recordChoice} />
            {notes.map((n) => (
              <CliNote key={n.id} level="info">
                {n.text}
              </CliNote>
            ))}
            {state.parked && (
              <CliNote level="info" className="justify-center text-center">
                {t('clichat.parkedNote')}
              </CliNote>
            )}
            {showNotice && (
              <CliNote level={lastNotice.level} className={lastNotice.level === 'output' ? 'shrink-0 overflow-x-auto overflow-y-hidden whitespace-pre font-mono text-[11px]' : undefined}>
                {lastNotice.level === 'update' ? t('clichat.updated') : lastNotice.level === 'unsent' ? t('clichat.unsent') : lastNotice.level === 'quiet' ? t('clichat.quietCommand', { cmd: lastNotice.text }) : lastNotice.level === 'switched' ? t('clichat.switched', { name: lastNotice.text ? ` (${lastNotice.text})` : '' }) : lastNotice.text}
              </CliNote>
            )}
            {(error || localError) && <CliNote level="error">{error || localError}</CliNote>}
          </div>

          {!pinnedBottom && (
            <button
              className="chat-jump-bottom"
              title={t('chat.jumpBottom')}
              onClick={() => {
                const el = scrollRef.current
                if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
                atBottom.current = true
                setPinnedBottom(true)
              }}
            >
              <ChevronDown size={16} />
            </button>
          )}
        </div>

        <div className="cli-chat-strips">
          {((!promptId && (activity.busy || waiting)) || queue.length > 0) && (
            <div className="cli-chat-activity">
              {!promptId && (activity.busy || waiting) && (
                <Working
                  chatKey={key}
                  since={turnStart.current}
                  compacting={!!state.compacting}
                  waiting={waiting}
                  writing={!!model.preview && !model.previewHides.length}
                  detail={tools.detail || (tools.calls ? t('clichat.agent.tools', { n: tools.calls }) : '')}
                />
              )}
              <QueueStrip
                items={queue.map((q) => ({ id: q.id, text: q.text, images: q.images.length }))}
                sendNowHint={t('clichat.sendNowHint')}
                onSendNow={(id) => {
                  const q = queueRef.current.find((x) => x.id === id)
                  if (q) steer(q)
                }}
                onEdit={editQueued}
                onDrop={(id) => setQueue(queueRef.current.filter((x) => x.id !== id))}
              />
            </div>
          )}
          <AgentsStrip agents={liveAgents} />
          <WorkStrip
            tasks={bg}
            since={(id) => bgSince.current.get(id)}
            delegations={delegations}
            onDismiss={(ids) => ids.forEach((id) => useDelegations.getState().finish(id))}
          />
        </div>
        {promptId && (
          <div key={promptId} className="cli-response" tabIndex={-1} role="group" aria-label={t('clichat.waiting')}>
            {question ? (
              <QuestionCard chatKey={key} q={question} onTerminal={toTerminal} onChoice={recordChoice} />
            ) : permission ? (
              <PermissionCard chatKey={key} p={permission} onTerminal={toTerminal} />
            ) : menu && (
              <MenuCard chatKey={key} menu={menu} plan={state.plan ?? null} onTerminal={toTerminal} onChoice={recordChoice} />
            )}
          </div>
        )}
        {/* Keep the composer mounted so a pending answer never loses a draft or attachments. */}
        <Composer
          ref={composerRef}
          chatKey={key}
          workspace={workspace}
          cli={cli}
          cwd={cwd}
          configDir={configDir}
          busy={canInterrupt}
          waiting={waiting}
          canSchedule={!params.assistant}
          dead={state.dead}
          parked={!!state.parked}
          suggestion={state.busy ? null : state.suggestion}
          getTitle={() => api?.title || titleRef.current}
          controls={
            <CliControls
              cli={cli}
              root={{ name: cwd.replace(/\/+$/, '').split('/').pop() || cwd, path: cwd }}
              state={state}
              usedModel={usedModel}
              liveModel={model.liveModel}
              model={shownModel}
              mode={shownMode}
              configDir={configDir}
              onModel={pickModel}
              onMode={pickMode}
              sessionsOpen={sessionsOpen}
              onSessions={() => setSessionsOpen((o) => !o)}
              onTerminal={toggleTerminal}
              onRestart={restart}
            />
          }
          onSubmit={(msg, now) => {
            atBottom.current = true
            submit(msg, now)
          }}
          onStop={() => stop()}
        />
      </div>
    </div>
  )
}

// The reply still streaming, revealed at the input rate instead of dumped whole
// each time the preview updates (lib/textDrain.ts).
export function LivePreview({
  text,
  final,
  landed,
  onGrow,
  onSettled
}: {
  text: string
  /** The turn has ended: once drawn out, the preview is done. */
  final: boolean
  /** The transcript copy of the reply is in (its text is hidden under the preview). */
  landed: boolean
  onGrow: () => void
  onSettled: () => void
}): JSX.Element {
  const shown = useDrainedText(text)
  // The drain schedules React state. Measuring inside its RAF sees the old
  // height and can lose the bottom lock when the next frame adds many lines.
  useLayoutEffect(onGrow, [shown, onGrow])
  // By ref: the pane hands over a new function each time it draws, and as a
  // dependency that started the fallback's wait over with every event.
  const settled = useRef(onSettled)
  settled.current = onSettled
  const drawn = shown === text
  useEffect(() => {
    if (!final) return
    // Done only once the transcript has the reply too: giving up the preview before
    // that leaves a gap, and the whole answer then pops in after it.
    if (landed && drawn) {
      settled.current()
      return
    }
    // Fallback for a turn whose reply never reaches the transcript (interrupted, errors).
    if (!landed) {
      const t = window.setTimeout(() => settled.current(), UNLANDED_SETTLE_MS)
      return () => window.clearTimeout(t)
    }
  }, [final, landed, drawn])
  return (
    <div className="chat-assistant-text cli-chat-preview">
      <Markdown text={shown} />
    </div>
  )
}

// waiting: the turn is held on the person (a permission card, a question, a
// menu). "Working" over a card that has been up for half an hour hid that.
function Working({
  chatKey,
  since,
  compacting,
  detail,
  writing,
  waiting
}: {
  chatKey: string
  since: number
  detail: string
  writing: boolean
  compacting?: boolean
  waiting: boolean
}): JSX.Element {
  const t = useT()
  const now = useTicker(!waiting)
  const mounted = useRef(Date.now())
  const from = since || mounted.current
  const last = Math.max(cliLive(chatKey)?.lastActivityAt ?? 0, from)
  const quiet = now - last
  return (
    <div className="cli-chat-working">
      <StatusIcon kind={waiting ? 'attn' : 'busy'} />
      <span className={waiting ? 'cli-chat-held' : 'chat-shimmer-text'}>
        {t(waiting ? 'clichat.waiting' : compacting ? 'clichat.compacting' : writing ? 'chat.writing' : 'clichat.working')}
      </span>
      {!waiting && <span className="chat-foot-live">{fmtDur(now - from)}</span>}
      {!waiting && !compacting && detail && <span className="cli-chat-detail" title={detail}>{detail}</span>}
      {!waiting && quiet > QUIET_MS && (
        <span className="chat-foot-quiet" title={t('chat.quietHint')}>
          {t('chat.quiet', { d: fmtDur(quiet) })}
        </span>
      )}
    </div>
  )
}
