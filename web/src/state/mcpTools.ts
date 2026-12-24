import { useSession, pathOf, widForPane, loadPaneState, rootsOfWid } from './session'
import { scheduleTool } from './reminders'
import { useNav } from './nav'
import { useAskUser } from './askUser'
import { useConfirmDialog } from './confirmDialog'
import { useBrowser, activeTab, activeTabId, type BrowserTab } from './browser'
import {
  browserUrl,
  pageCall,
  pageCapture,
  pageClick,
  pageFill,
  pageLogs,
  pageOutline,
  pageScroll,
  panelKind
} from '../lib/browserPage'
import { askChatTurn, listAgents, resolveAgent, returnToCaller } from './agents'
import { useDelegations } from './delegations'
import { contextBus } from '../bridge/contextBus'
import {
  ensureEditorIn,
  addTerminal,
  addChat,
  togglePanel,
  addRootPanel,
  getApiFor,
  type SplitDir
} from '../dock/registry'
import { rosterFor, rootOfPane, type RosterEntry } from './roster'
import { terminalReply } from './askAgent'
import { useAgentGroups, teamOfPane, type TeamTask } from './agentGroups'
import { taskLine } from './teamContext'
import { leaveTeam, nextTeamColor } from './teamOps'
import { useGroupLog } from './groupLog'
import { useGoals, findGoal, boardText, boardUpdateFor, clipPost, BOARD_CAP, type PostKind } from './goals'
import { classifyTerminalCommand } from '../lib/terminalCommand'
import { addEdge, dropEdge, wouldCycle, type AskEdges } from '../lib/askGraph'
import { REPLY_CAP, clipNotice, clipText } from '../lib/clip'
import { wakeText } from '../lib/wake'

// Delegations that are currently WAITING for an answer, as caller → target
// edges. Only waiting ones: a fire-and-forget ask blocks nobody.
const waitingOn: AskEdges = new Map()

// Executes a riven MCP tool call forwarded from the main process and returns a
// result string. UI actions run against the active workspace's dock. Mirrors the
// native ChatAskServer dispatch (main.swift), scoped to what the port supports.

// Implemented riven MCP tools with labels, for the settings toggle list. Keep in
// sync with MCP_TOOLS (implemented: true) in tauri/catalog/tools.ts.
export const MCP_TOOL_LABELS: Array<{ name: string; ko: string; en: string }> = [
  { name: 'riven_open_file', ko: '에디터에 파일 열기', en: 'Open file in editor' },
  { name: 'riven_panels', ko: '패널 목록', en: 'List panels' },
  { name: 'riven_open_panel', ko: '패널 열기', en: 'Open panel' },
  { name: 'riven_close_panel', ko: '패널 닫기', en: 'Close panel' },
  { name: 'riven_workspaces', ko: '워크스페이스 목록', en: 'List workspaces' },
  { name: 'riven_open_workspace', ko: '워크스페이스 열기', en: 'Open workspace' },
  { name: 'riven_add_root', ko: '워크스페이스에 루트 폴더 추가', en: 'Add a root folder' },
  { name: 'riven_remove_root', ko: '워크스페이스에서 루트 폴더 제거', en: 'Remove a root folder' },
  { name: 'riven_api_request', ko: 'HTTP 요청 실행', en: 'HTTP request' },
  { name: 'riven_db_connections', ko: 'DB: 데이터 소스 목록', en: 'DB: data sources' },
  { name: 'riven_db_browse', ko: 'DB: 스키마/객체 탐색', en: 'DB: browse' },
  { name: 'riven_db_describe', ko: 'DB: 테이블 구조', en: 'DB: describe' },
  { name: 'riven_db_query', ko: 'DB: 읽기 쿼리', en: 'DB: read query' },
  { name: 'riven_db_execute', ko: 'DB: 변경 실행(확인 필요)', en: 'DB: execute (confirmed)' },
  { name: 'riven_open_browser', ko: '브라우저에 URL 열기', en: 'Open URL in browser' },
  { name: 'riven_screenshot', ko: '브라우저 스크린샷', en: 'Browser screenshot' },
  { name: 'riven_browser_open', ko: '브라우저: 열기', en: 'Browser: open' },
  { name: 'riven_browser_tab', ko: '브라우저: 탭 전환/닫기', en: 'Browser: tabs' },
  { name: 'riven_browser_state', ko: '브라우저: 상태 읽기', en: 'Browser: state' },
  { name: 'riven_browser_go', ko: '브라우저: 뒤로/앞으로/새로고침', en: 'Browser: navigate' },
  { name: 'riven_browser_read', ko: '브라우저: 페이지 내용 읽기', en: 'Browser: read page' },
  { name: 'riven_browser_click', ko: '브라우저: 클릭', en: 'Browser: click' },
  { name: 'riven_browser_fill', ko: '브라우저: 입력/제출', en: 'Browser: fill' },
  { name: 'riven_browser_wait', ko: '브라우저: 대기', en: 'Browser: wait' },
  { name: 'riven_browser_scroll', ko: '브라우저: 스크롤', en: 'Browser: scroll' },
  { name: 'riven_browser_logs', ko: '브라우저: 콘솔·네트워크 로그', en: 'Browser: console & network' },
  { name: 'riven_browser_eval', ko: '브라우저: JS 실행', en: 'Browser: eval JS' },
  { name: 'riven_agents', ko: '에이전트 목록', en: 'List agents' },
  { name: 'riven_ask_agent', ko: '에이전트에 위임', en: 'Delegate to an agent' },
  { name: 'riven_ask_agents', ko: '여러 에이전트에 위임', en: 'Delegate to agents' },
  { name: 'riven_group_add_agent', ko: '팀에 에이전트 추가', en: 'Add agent to team' },
  { name: 'riven_group_remove_agent', ko: '팀에서 빼기', en: 'Take agent off team' },
  { name: 'riven_group_delete', ko: '팀 해체', en: 'Disband team' },
  { name: 'riven_group_broadcast', ko: '팀 전체에 전달', en: 'Broadcast to team' },
  { name: 'riven_team_tasks', ko: '팀 작업 목록', en: 'Team tasks' },
  { name: 'riven_team_update', ko: '팀 이름·리드 변경', en: 'Rename team / set lead' },
  { name: 'riven_goal_start', ko: '목표 시작', en: 'Start a goal' },
  { name: 'riven_goal_state', ko: '목표판 읽기', en: 'Read the goal board' },
  { name: 'riven_goal_post', ko: '목표판에 올리기', en: 'Post to the goal board' },
  { name: 'riven_goal_round', ko: '목표 라운드 실행', en: 'Run a goal round' },
  { name: 'riven_goal_finish', ko: '목표 종료', en: 'Close the goal' },
  { name: 'riven_start_pipeline', ko: '파이프라인 실행', en: 'Start pipeline' },
  { name: 'riven_note_list', ko: '메모 목록', en: 'List notes' },
  { name: 'riven_note_read', ko: '메모 읽기', en: 'Read note' },
  { name: 'riven_schedule_add', ko: '일정·할 일 추가', en: 'Add reminder or to-do' },
  { name: 'riven_schedule_list', ko: '일정·할 일 조회', en: 'List reminders and to-dos' },
  { name: 'riven_note_write', ko: '메모 쓰기', en: 'Write note' },
  { name: 'riven_note_append', ko: '메모 이어쓰기', en: 'Append note' },
  { name: 'riven_doc_write', ko: '문서(.md) 쓰기', en: 'Write doc' },
  { name: 'riven_note_save_file', ko: '메모를 파일로 저장', en: 'Save note to file' }
]

// EVERY tool acts on the workspace of the agent that called it, never on the one
// the user happens to be looking at.
//
// The attribution is resolved ONCE, synchronously, when the call arrives, and
// then carried explicitly as `Ctx` through every helper. It used to live in a
// module-level "current caller" that helpers re-read on demand — which held only
// until the first `await`. Any tool that resolved its workspace after awaiting
// (browserOpen/browserGo re-reading state for their reply, and worst of all
// group_remove_agent / group_delete resolving their dock AFTER a confirmation
// the human might sit on for minutes) would pick up whichever agent had called
// in since, and act on that workspace instead. group_delete closing every chat
// pane in an unrelated workspace was the sharpest edge of it.
interface Caller {
  key: string | null // the chat pane the agent IS (RIVEN_CHAT_KEY), when riven spawned it
  cwd: string | null // the directory it runs in, used when there is no key
  // Register a callback for "the agent hung up". Only blocking tools need it.
  onCancel?: (fn: () => void) => void
}

interface Ctx {
  // The calling pane, ONLY if it is still open, and ONLY if it is a chat pane.
  chatPane: string | null
  // The calling pane whatever its kind (chat or terminal), for attribution.
  pane: string | null
  // The caller's OWN key as it identified itself, whether or not it resolved to
  // a known pane. `pane` requires an entry in the session tree, which a terminal
  // only gets once the user customises it — so it is null for most terminals and
  // cannot be used to keep an agent from delegating to itself.
  self: string | null
  // The workspace that owns this call; null when it cannot be established.
  ws: string | null
  cwd: string | null
  onCancel?: (fn: () => void) => void
}

// The pane the call came from, if it is still open. Unlike getDelegator() this
// does not care which workspace is on screen: the key came with the call itself.
function livePane(key: string | null): string | null {
  if (!key) return null
  if (key.startsWith('chat-assistant-global-')) return key
  const st = useSession.getState()
  for (const s of Object.values(st.sessions)) if (s.panes?.[key]) return key
  return null
}

// Resolve a call's workspace. There is deliberately NO fallback to the active
// workspace. That fallback is what made a background agent's browser tab, file
// or panel appear in whatever workspace the user was looking at: attribution
// failed silently and the visible workspace absorbed the action. Null is the
// honest answer, and the tools below report it instead of acting on the wrong
// workspace.
function resolveCtx(caller: Caller): Ctx {
  const pane = livePane(caller.key)
  // Only a chat pane can host a blocking prompt or receive a delegation. A pane
  // key that is a TERMINAL must not be treated as one: `panes` holds any pane the
  // user has customised (colouring a terminal tab puts term-N in it), so a
  // "is it in panes" test alone let the confirm prompt queue against a terminal, where
  // nothing renders it and the call simply blocked until it timed out.
  // (A CLI chat is a chat pane: chat-<id>, or clichat-<id> for the ones
  // opened from the experimental command.)
  const chatPane = pane && /^(chat|clichat)-/.test(pane) ? pane : null
  const ws = ((): string | null => {
    // widForPane falls back to the active workspace for an unknown pane; go
    // direct so attribution can fail honestly instead of hitting the screen.
    if (pane?.startsWith('chat-assistant-global-')) return null
    if (pane) {
      const st = useSession.getState()
      for (const [wid, s] of Object.entries(st.sessions)) if (s.panes?.[pane]) return wid
    }
    // A CLI typed into a riven terminal: its key names the terminal pane, whose
    // sink knows the workspace. Beats cwd — the user may have cd'd anywhere.
    const term = caller.key?.match(/^term-(\d+)$/)
    if (term) {
      const w = contextBus.workspaceOfPane(Number(term[1]))
      if (w) return w
    }
    // No pane (a terminal agent, or a CLI riven did not spawn): attribute by the
    // directory it runs in. riven always spawns an agent with cwd = its workspace,
    // so this covers everything the key doesn't.
    const cwd = caller.cwd
    if (!cwd) return null
    const open = useSession.getState().openWorkspaces
    const exact = open.find((w) => pathOf(w) === cwd)
    if (exact) return exact
    // A subdirectory of an open workspace still belongs to it; prefer the deepest
    // match so nested workspaces resolve to the closest one.
    const inside = open
      .filter((w) => cwd.startsWith(pathOf(w).replace(/\/?$/, '/')))
      .sort((a, b) => pathOf(b).length - pathOf(a).length)
    return inside[0] ?? null
  })()
  return { chatPane, pane, self: caller.key ?? null, ws, cwd: caller.cwd }
}

// Message used whenever a UI action cannot be attributed to a workspace. Naming
// the cwd makes the fix obvious (open that folder as a workspace).
function unattributed(c: Ctx): string {
  return `error: riven could not tell which workspace this call belongs to (cwd: ${c.cwd ?? 'unknown'}), so it refused to act on the one on screen. Run the agent from a riven chat pane, or from a directory inside an open workspace.`
}
// The caller's dock. Null when that workspace isn't mounted right now (LRU), in
// which case dock-manipulating tools report it instead of acting on the wrong one.
function callerApi(c: Ctx): ReturnType<typeof getApiFor> {
  return getApiFor(c.ws)
}

type Args = Record<string, unknown>
const s = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v))

// A database write waits for the person's word in its own dialog. The dialog does
// not need a conversation to belong to, so it is not refused for a non-chat caller.
function confirmDb(args: Args, onCancel?: (fn: () => void) => void): Promise<string> {
  const question = s(args.question)
  const options = Array.isArray(args.options) ? (args.options as unknown[]).map(s) : []
  if (!options.length) return Promise.resolve('error: options is required')
  return new Promise<string>((resolve) => {
    const id = useConfirmDialog.getState().ask({ title: question.split('\n')[0] || question, body: question, options, resolve })
    // The agent gave up or the call timed out: nothing would run on an answer now.
    onCancel?.(() => useConfirmDialog.getState().drop(id))
  })
}

// The person's word before a tool that reaches outside riven runs, or before
// text is typed into a terminal (mcp::asks_first, askOneAgent). Asked through
// the ask queue, not the confirm dialog: the queue is what a paired phone
// sees and answers, and it draws the question in the pane that asked. The
// dialog is a window of the desktop app only, so with the person on their
// phone the agent sat waiting for a click nobody was there to make.
const APPROVE = '허용'
function askApproval(title: string, detail: string, c: Ctx): Promise<string> {
  return new Promise<string>((resolve) => {
    const id = Math.random().toString(36).slice(2)
    useAskUser.getState().enqueue({
      id,
      chatKey: c.chatPane ?? null,
      question: detail ? `${title}\n\n${detail}` : title,
      options: [APPROVE, '거부'],
      resolve
    })
    // The call is gone (cancelled, timed out): an answer now would run nothing.
    c.onCancel?.(() => useAskUser.getState().expire(id))
  })
}

async function askUser(args: Args, c: Ctx): Promise<string> {
  const question = s(args.question)
  const options = Array.isArray(args.options) ? (args.options as unknown[]).map(s) : []
  if (!options.length) return 'error: options is required'
  // A blocking prompt may ONLY appear in the conversation that asked it. If the
  // caller is not a riven chat pane there is nowhere it can render without
  // interrupting an unrelated workspace, so refuse rather than guess: the agent
  // asks in plain text instead.
  const pane = c.chatPane
  if (!pane)
    return 'riven: confirm is only available to riven chat panes.'
  return new Promise<string>((resolve) => {
    const id = Math.random().toString(36).slice(2)
    useAskUser.getState().enqueue({ id, chatKey: pane, question, options, resolve })
    // If the agent gives up first, the prompt must stop pretending it can still
    // be answered — the click would go nowhere.
    c.onCancel?.(() => useAskUser.getState().expire(id))
  })
}

async function openFile(args: Args, c: Ctx): Promise<string> {
  const given = s(args.path)
  if (!given) return 'error: path is required'
  const ws = c.ws
  if (!ws) return unattributed(c)
  // A relative path is the caller's: against the directory it runs in, else its
  // workspace. It used to be handed to the editor as it came, which opened an
  // empty tab named after it.
  const base = (c.cwd || pathOf(ws)).replace(/\/+$/, '')
  const p = given.startsWith('/') ? given : `${base}/${given.replace(/^\.\//, '')}`
  // Only a file that exists: a wrong path or a folder also opened an empty tab
  // and was reported as "opened".
  const cut = p.lastIndexOf('/')
  const siblings = await window.api.workspace.readDir(p.slice(0, cut) || '/').catch(() => [])
  const hit = siblings.find((e) => e.name === p.slice(cut + 1))
  if (!hit) return `error: no such file: ${p}`
  if (hit.isDirectory) return `error: ${p} is a folder, not a file`
  // Open the tab and the editor panel in the CALLER's workspace. Previously both
  // went to the active workspace, so a background agent's file opened on top of
  // whatever the user was doing.
  useSession.getState().openFileIn(ws, p)
  ensureEditorIn(getApiFor(ws))
  const line = typeof args.line === 'number' ? args.line : undefined
  if (line) useNav.getState().requestReveal(p, line, 1)
  return `opened ${p}${line ? `:${line}` : ''} in ${pathOf(ws)}`
}

function listPanels(c: Ctx): string {
  const api = callerApi(c)
  if (!api) return 'no panels'
  // Each panel names the folder it works in: its own root, or the workspace's folder.
  const own = c.ws ? pathOf(c.ws) : null
  const panels = api.panels.map((p) => ({
    id: p.id,
    kind: panelKind(p.id, (p as { component?: string }).component),
    // A terminal's stored title opens with a prompt mark the tab strips.
    title: (p.title ?? '').replace(/^❯\s*/, ''),
    root: (p.params as { root?: string; chatKey?: string } | undefined)?.root ?? own
  }))
  return JSON.stringify(panels)
}

const PANEL_KINDS = new Set(['editor', 'search', 'git', 'preview', 'notes', 'api', 'db'])
const SPLIT_DIRS = new Set(['right', 'below', 'left', 'above'])
// The agent a chat pane runs. Claude when unsaid; the CLI's own names and the
// product names are both understood, since that is how a model will say it.
function chatCli(v: unknown): 'claude' | 'codex' | { error: string } {
  const a = s(v).trim().toLowerCase()
  if (!a || a === 'claude' || a === 'claude code' || a === 'claude-code') return 'claude'
  if (a === 'codex' || a === 'openai codex' || a === 'gpt') return 'codex'
  return { error: `error: unknown agent "${s(v)}", use claude or codex` }
}

async function openPanel(args: Args, c: Ctx): Promise<string> {
  const kind = s(args.kind)
  // Every open names the caller's workspace. Without it these three went to the
  // dock on screen, so a background agent's terminal/chat/panel appeared on top
  // of whatever the user was doing in a different workspace.
  const ws = c.ws
  if (!ws) return unattributed(c)
  if (!callerApi(c)) return notMounted(c)
  // The folder the panel works in. A workspace with several roots needs one named, so
  // the panel never lands in a folder the agent did not mean.
  const roots = rootsOfWid(ws, useSession.getState().sessions)
  const rootArg = s(args.root).trim()
  if (rootArg && !roots.includes(rootArg)) return `error: "${rootArg}" is not a root of this workspace. Roots: ${roots.join(', ')}`
  const root = rootArg || undefined
  const ROOTABLE = ['terminal', 'chat', 'git', 'search', 'explorer']
  if (roots.length > 1 && !root && ROOTABLE.includes(kind)) {
    return `error: this workspace has several roots. Pass root (one of: ${roots.join(', ')}).`
  }
  if (kind === 'terminal') {
    // `command` and `dir` were being dropped, so an agent could open a terminal
    // but never start anything in it or say where it should go — which is most
    // of the point of opening one. addTerminal has always taken both.
    const command = s(args.command).trim() || undefined
    const dir = SPLIT_DIRS.has(s(args.dir)) ? (s(args.dir) as SplitDir) : undefined
    // The command goes to a login shell, so this is arbitrary code execution
    // with the user's privileges, asked for by a model. Starting a known agent
    // CLI is the intended use and runs outright; anything else asks first —
    // including a launcher with shell syntax stapled to it (`claude; rm -rf ~`).
    if (command) {
      const verdict = classifyTerminalCommand(command)
      if (!verdict.allow) {
        const ok = await confirmAsk(
          `에이전트가 새 터미널에서 이 명령을 실행하려고 합니다:\n\n${command}\n\n실행할까요?`,
          c
        )
        if (!ok) return `refused by the user: ${command}`
      }
    }
    // The new pane's id, so the caller can close what it opened.
    const dock = callerApi(c)
    const had = new Set(dock?.panels.map((p) => p.id))
    addTerminal(command, dir, undefined, ws, root)
    const id = dock?.panels.find((p) => !had.has(p.id))?.id
    return JSON.stringify({ opened: 'terminal', id: id ?? null, ...(command ? { command } : {}) })
  }
  if (kind === 'chat') {
    const cli = chatCli(args.agent)
    if (typeof cli !== 'string') return cli.error
    const dir = SPLIT_DIRS.has(s(args.dir)) ? (s(args.dir) as SplitDir) : undefined
    const title = s(args.title).trim() || undefined
    const message = s(args.message).trim() || undefined
    // Beside the pane that asked, without taking the user's focus.
    const model = s(args.model).trim() || undefined
    const id = addChat(message, dir ?? 'right', model, c.chatPane ?? undefined, title, true, undefined, undefined, ws, cli, root)
    if (!id) return notMounted(c)
    return JSON.stringify({ opened: 'chat', agent: cli, id, title: title ?? (cli === 'codex' ? 'Codex' : 'Claude Code') })
  }
  if (kind === 'git' || kind === 'search' || kind === 'explorer') {
    if (root) addRootPanel(kind, root, ws)
    else togglePanel(kind, ws)
    return root ? `opened ${kind} in ${root}` : `opened ${kind}`
  }
  if (PANEL_KINDS.has(kind)) {
    togglePanel(kind as 'editor' | 'preview' | 'notes' | 'api' | 'db', ws)
    return `opened ${kind}`
  }
  return `error: unknown panel kind "${kind}"`
}

// The caller's workspace is known but isn't mounted right now (the mounted set is
// LRU-bounded), so its dock cannot be manipulated. Say so rather than acting on
// the mounted one.
function notMounted(c: Ctx): string {
  return `error: workspace ${c.ws ? pathOf(c.ws) : '?'} is not currently mounted in riven, so its panels can't be changed. Switch to it and try again.`
}

// ---- notes / docs tools ----
function notesChanged(): void {
  window.dispatchEvent(new Event('riven:notes-changed'))
}
async function noteList(c: Ctx): Promise<string> {
  const ws = c.ws
  if (!ws) return unattributed(c)
  const list = await window.api.notes.list(pathOf(ws))
  return JSON.stringify(list.map((n) => ({ note: n.name, title: n.title })))
}
async function noteRead(args: Args, c: Ctx): Promise<string> {
  const ws = c.ws
  if (!ws) return unattributed(c)
  if (!s(args.note)) return 'error: note is required (an id or title from riven_note_list)'
  const content = await window.api.notes.read(pathOf(ws), s(args.note))
  return content ?? `error: no note "${s(args.note)}" (see riven_note_list)`
}
async function noteWrite(args: Args, c: Ctx): Promise<string> {
  const ws = c.ws
  if (!ws) return unattributed(c)
  const before = new Set((await window.api.notes.list(pathOf(ws))).map((n) => n.name))
  const name = await window.api.notes.write(
    pathOf(ws),
    args.note ? s(args.note) : null,
    s(args.title),
    s(args.body)
  )
  togglePanel('notes', ws)
  notesChanged()
  // Say which happened. A `note` that matched nothing used to make a second
  // note in silence, and the agent went on believing it had replaced the first.
  if (before.has(name)) return `replaced note "${name}"`
  return args.note
    ? `wrote NEW note "${name}" (nothing matched "${s(args.note)}"; pass this id as note to replace it)`
    : `wrote note "${name}" (pass this id as note to replace or append to it)`
}
async function noteAppend(args: Args, c: Ctx): Promise<string> {
  const ws = c.ws
  if (!ws) return unattributed(c)
  const name = await window.api.notes.append(pathOf(ws), s(args.note), s(args.body))
  if (!name) return `error: no note "${s(args.note)}" (see riven_note_list)`
  notesChanged()
  return `appended to "${name}"`
}
async function docWrite(args: Args, c: Ctx): Promise<string> {
  const ws = c.ws
  if (!ws) return unattributed(c)
  const res = await window.api.notes.writeFile(pathOf(ws), s(args.path), s(args.body), !!args.overwrite)
  if (!res.ok) return `error: ${res.error}`
  if (res.path) {
    // Show the written doc in the CALLER's workspace, not the visible one.
    useSession.getState().openFileIn(ws, res.path)
    ensureEditorIn(getApiFor(ws))
  }
  return `wrote ${res.path}`
}
async function noteSaveFile(args: Args, c: Ctx): Promise<string> {
  const ws = c.ws
  if (!ws) return unattributed(c)
  const res = await window.api.notes.saveToFile(
    pathOf(ws),
    s(args.note),
    s(args.path),
    !!args.overwrite
  )
  return res.ok ? `saved to ${res.path}` : `error: ${res.error}`
}

function closePanel(args: Args, c: Ctx): string {
  const id = s(args.id)
  const api = callerApi(c)
  if (!api) return c.ws ? notMounted(c) : unattributed(c)
  const panel = api.getPanel(id)
  if (!panel) return `error: no panel with id "${id}"`
  api.removePanel(panel)
  return `closed ${id}`
}

function listWorkspaces(): string {
  const st = useSession.getState()
  // Each workspace lists its root folders (its own first). Several roots is a group.
  const list = st.openWorkspaces.map((wid) => {
    const roots = rootsOfWid(wid, st.sessions)
    return {
      path: pathOf(wid),
      active: wid === st.activeWorkspace,
      group: roots.length > 1,
      roots
    }
  })
  return JSON.stringify(list)
}

async function openWorkspace(args: Args): Promise<string> {
  const p = s(args.path).replace(/\/+$/, '')
  if (!p) return 'error: path is required'
  if (!p.startsWith('/')) return 'error: path must be an absolute folder path'
  // Only a folder that exists. Anything was taken, so a mistyped path made an
  // empty workspace and put it in front of the user.
  const open = useSession.getState().openWorkspaces.some((w) => pathOf(w) === p)
  if (!open) {
    const cut = p.lastIndexOf('/')
    const siblings = await window.api.workspace.readDir(p.slice(0, cut) || '/').catch(() => [])
    if (!siblings.some((e) => e.name === p.slice(cut + 1) && e.isDirectory))
      return `error: ${p} is not a folder that exists`
  }
  useSession.getState().openWorkspace(p)
  return `${open ? 'switched to' : 'opened'} workspace ${p}`
}

/**
 * Add a folder to a workspace's roots, or take one out. The workspace is the
 * caller's own unless one is named (by its folder), and only an open one.
 */
async function changeRoots(args: Args, c: Ctx, add: boolean): Promise<string> {
  const path = s(args.path).replace(/\/+$/, '')
  if (!path.startsWith('/')) return 'error: path must be an absolute folder path'
  const st = useSession.getState()
  const named = s(args.workspace).replace(/\/+$/, '')
  const wid = named ? st.openWorkspaces.find((w) => pathOf(w) === named) : c.ws
  if (!wid) return named ? `error: no open workspace at ${named} (see riven_workspaces)` : unattributed(c)
  const roots = rootsOfWid(wid, st.sessions)
  if (add) {
    if (roots.includes(path)) return `${path} is already a root of ${pathOf(wid)}`
    // Its parent's listing says whether it is there and a folder.
    const cut = path.lastIndexOf('/')
    const siblings = await window.api.workspace.readDir(path.slice(0, cut) || '/').catch(() => [])
    if (!siblings.some((e) => e.name === path.slice(cut + 1) && e.isDirectory)) return `error: ${path} is not a folder that exists`
    st.addRoot(wid, path)
  } else {
    if (path === pathOf(wid)) return "error: a workspace's own folder cannot be removed from it"
    if (!roots.includes(path)) return `error: ${path} is not a root of ${pathOf(wid)}`
    st.removeRoot(wid, path)
  }
  return JSON.stringify({ workspace: pathOf(wid), roots: rootsOfWid(wid, useSession.getState().sessions) })
}

// ---- browser tools (riven_browser_*) ----
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const clip = (v: unknown): string => {
  const str = typeof v === 'string' ? v : JSON.stringify(v)
  return str && str.length > 8000 ? str.slice(0, 8000) + '\n… (truncated)' : (str ?? '')
}

// How long a tool waits for a page it navigated to. Past this it answers with
// loading:true rather than holding the agent on a page that never finishes.
const LOAD_LIMIT_MS = 20_000
// How long a load gets to BEGIN after something that may have started one.
const LOAD_START_MS = 250
// A script that has not answered by now is almost always stuck behind a
// dialog the page opened (alert/confirm) and that a person has to answer.
const SCRIPT_LIMIT_MS = 30_000

const DIALOG_HINT =
  'error: the page did not answer. It is probably showing a dialog (alert/confirm) that the user has to answer in riven before the page can go on.'

function tabOf(ws: string, id: string): BrowserTab | undefined {
  return useBrowser.getState().byWs[ws]?.tabs.find((t) => t.id === id)
}

// Watch one tab for a load. Start it BEFORE the action that may navigate: the
// load events are pushed from the native side, and a fast page can begin and
// finish between two polls, which a poll would read as "nothing happened".
function watchLoad(ws: string, id: string): { done: (maybe?: boolean) => Promise<boolean> } {
  // Only "loading" counts as a load having begun. The address alone changes
  // for an in-page move (history.pushState, a #hash) that loads nothing.
  let began = !!tabOf(ws, id)?.loading
  let wake: (() => void) | null = null
  const off = useBrowser.subscribe(() => {
    if (tabOf(ws, id)?.loading) began = true
    wake?.()
  })
  const tick = (ms: number): Promise<void> =>
    new Promise((r) => {
      const h = setTimeout(r, ms)
      wake = () => {
        clearTimeout(h)
        r()
      }
    })
  return {
    // maybe: the action might not navigate at all (a click), so give a load a
    // short moment to begin and return if none did. Resolves false when the
    // page was still loading at the limit.
    done: async (maybe = false) => {
      try {
        const t0 = Date.now()
        const startBy = maybe ? LOAD_START_MS : 2000
        while (!began && Date.now() - t0 < startBy) await tick(50)
        if (!began) return true
        while (Date.now() - t0 < LOAD_LIMIT_MS) {
          const t = tabOf(ws, id)
          if (!t) return true
          if (!t.loading) {
            // The title arrives a moment after the load ends, and a page that
            // could not be reached is followed by its error page loading.
            await sleep(60)
            if (!tabOf(ws, id)?.loading) return true
            continue
          }
          await tick(100)
        }
        return false
      } finally {
        off()
      }
    }
  }
}

// Ensure the caller's workspace has an open browser panel with a tab, and
// return its tab id.
async function ensureBrowser(c: Ctx): Promise<{ ws: string; tabId: string } | string> {
  const ws = c.ws
  if (!ws) return unattributed(c)
  const api = callerApi(c)
  // Check AND open in the caller's dock. These disagreed: the check asked the
  // caller's dock whether it had a preview panel, then opened one in the dock on
  // screen — so a background agent's browsing surfaced in the visible workspace.
  let fresh = false
  if (api && !api.getPanel('preview')) {
    togglePanel('preview', ws)
    fresh = true
  }
  useBrowser.getState().ensureWs(ws)
  const cur = useBrowser.getState().byWs[ws]
  if (!cur || cur.tabs.length === 0) {
    useBrowser.getState().newTab(ws, 'about:blank')
    fresh = true
  }
  for (let i = 0; i < 80; i++) {
    const id = activeTabId(ws)
    if (id) {
      // Only a view that was just made needs a moment to exist. This used to
      // be paid on every call, 120ms on each read and click.
      if (fresh) await sleep(120)
      return { ws, tabId: id }
    }
    await sleep(50)
  }
  return 'error: browser did not become ready'
}

// Run a script in the caller's page. A page that is still loading is waited
// for first: the tab's URL changes as soon as a navigation is asked for, while
// the document stays the old one until it commits, so reading at once returned
// the PREVIOUS page under the new address.
async function browserEval(code: string, c: Ctx, nav = false): Promise<string> {
  const b = await ensureBrowser(c)
  if (typeof b === 'string') return b
  const tab = tabOf(b.ws, b.tabId)
  if (tab && !tab.view) return 'error: no page is open in this tab (use riven_browser_open first)'
  if (tab?.loading) await watchLoad(b.ws, b.tabId).done()
  const w = nav ? watchLoad(b.ws, b.tabId) : null
  const from = tabOf(b.ws, b.tabId)?.url
  let timer: ReturnType<typeof setTimeout> | undefined
  const out = await Promise.race([
    window.api.browser.execJs(b.tabId, code),
    new Promise<string>((r) => {
      timer = setTimeout(() => r(DIALOG_HINT), SCRIPT_LIMIT_MS)
    })
  ])
  clearTimeout(timer)
  // The native side gives up on its own syntax probe first (10s).
  const text = out === 'error: script timed out' ? DIALOG_HINT : clip(out)
  if (!w) return text
  // The action may have left the page (a link, a submit). Wait for where it
  // went, and say so: the next read is then of the new page, not this one.
  const done = await w.done(true)
  const to = tabOf(b.ws, b.tabId)?.url
  if (to && to !== from) return `${text} (page is now ${to}${done ? '' : ', still loading'})`
  return text
}

function browserStateText(c: Ctx): string {
  const ws = c.ws
  if (!ws) return unattributed(c)
  const cur = useBrowser.getState().byWs[ws]
  const tab = activeTab(ws)
  return JSON.stringify({
    url: tab?.url ?? null,
    title: tab?.title ?? null,
    loading: tab?.loading ?? false,
    canGoBack: tab?.canBack ?? false,
    canGoForward: tab?.canForward ?? false,
    tabs: (cur?.tabs ?? []).map((tb, i) => ({
      index: i,
      url: tb.url,
      title: tb.title,
      ...(tb.id === cur?.activeId ? { active: true } : {})
    }))
  })
}

// Navigate the caller's browser (the front tab, or a new one) and wait for
// the page. Returns the tab, or an error string.
async function browserLoad(
  c: Ctx,
  url: string,
  newTab: boolean
): Promise<{ ws: string; tabId: string } | string> {
  const ws = c.ws
  if (!ws) return unattributed(c)
  const full = browserUrl(url)
  const api = callerApi(c)
  if (api && !api.getPanel('preview')) togglePanel('preview', ws)
  useBrowser.getState().ensureWs(ws)
  const cur = useBrowser.getState().byWs[ws]
  let id: string
  if (newTab || !cur || cur.tabs.length === 0 || !cur.activeId) {
    id = useBrowser.getState().newTab(ws, full)
    const w = watchLoad(ws, id)
    await w.done()
  } else {
    id = cur.activeId
    const w = watchLoad(ws, id)
    useBrowser.getState().navigate(ws, full)
    await w.done()
  }
  return { ws, tabId: id }
}

async function browserOpen(args: Args, c: Ctx): Promise<string> {
  const url = s(args.url)
  if (!url) return 'error: url is required'
  const b = await browserLoad(c, url, !!args.new_tab)
  if (typeof b === 'string') return b
  return browserStateText(c)
}

async function browserTab(args: Args, c: Ctx): Promise<string> {
  const ws = c.ws
  if (!ws) return unattributed(c)
  const a = s(args.action) || 'select'
  if (a !== 'select' && a !== 'close') return `error: unknown action "${a}" (select | close)`
  const cur = useBrowser.getState().byWs[ws]
  // No index means "the one in front" — closing the current tab is the common
  // case, and it used to fail with "no tab at index -1".
  const tab =
    typeof args.index === 'number'
      ? cur?.tabs[args.index]
      : cur?.tabs.find((t) => t.id === cur.activeId)
  if (!tab)
    return typeof args.index === 'number'
      ? `error: no tab at index ${args.index}`
      : 'error: no open tab in this workspace'
  if (a === 'close') useBrowser.getState().closeTab(ws, tab.id)
  else useBrowser.getState().selectTab(ws, tab.id)
  return browserStateText(c)
}

async function browserGo(args: Args, c: Ctx): Promise<string> {
  const a = s(args.action)
  if (!['back', 'forward', 'reload', 'stop'].includes(a)) return `error: unknown action "${a}"`
  const b = await ensureBrowser(c)
  if (typeof b === 'string') return b
  const tab = tabOf(b.ws, b.tabId)
  if (a === 'back' && !tab?.canBack) return 'error: there is no page to go back to'
  if (a === 'forward' && !tab?.canForward) return 'error: there is no page to go forward to'
  const w = watchLoad(b.ws, b.tabId)
  await window.api.browser.go(b.tabId, a as 'back' | 'forward' | 'reload' | 'stop')
  // back/forward inside one document (history.pushState) loads nothing.
  await w.done(a !== 'reload')
  return browserStateText(c)
}

async function browserWait(args: Args, c: Ctx): Promise<string> {
  const sel = s(args.selector)
  if (!sel) return 'error: selector is required'
  const timeout = Math.min(60000, typeof args.timeout_ms === 'number' ? args.timeout_ms : 5000)
  const b = await ensureBrowser(c)
  if (typeof b === 'string') return b
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const hit = await window.api.browser.execJs(
      b.tabId,
      `!!document.querySelector(${JSON.stringify(sel)})`
    )
    if (hit === true) return 'matched'
    // A selector the page cannot parse never matches: say so now.
    if (typeof hit === 'string' && hit.startsWith('error:')) return hit
    await sleep(150)
  }
  return `timeout: "${sel}" did not appear in ${timeout}ms`
}

// Console output and requests of the caller's page. Nothing is recorded until
// an agent first asks: that call installs the recorder (now, and at the start
// of every later document of the tab), so it can only show what came after.
async function browserLogs(args: Args, c: Ctx): Promise<string> {
  const kind = s(args.kind) || 'console'
  if (kind !== 'console' && kind !== 'network') return `error: unknown kind "${kind}" (console | network)`
  const read = pageCall(pageLogs, kind, s(args.pattern), !!args.clear)
  const out = await browserEval(read, c)
  if (out !== '(off)') return out
  const b = await ensureBrowser(c)
  if (typeof b === 'string') return b
  const on = await window.api.browser.addScript(b.tabId, pageCall(pageCapture))
  if (typeof on === 'string' && on.startsWith('error:')) return on
  return 'recording started just now, so there is nothing to show yet. Reload the page (riven_browser_go reload) or repeat the action, then ask again.'
}

// ---- agent delegation tools ----
// How long a delegated agent may stay SILENT before the caller stops waiting.
// Not a cap on the work: a member building for an hour reports activity the
// whole time (see askChatTurnNow), and waiting costs the caller nothing.
const QUIET_LIMIT_MS = 300_000
const NO_REPLY = '(no sign of life for 5 min, stopped waiting)'
// Delegation NEVER crosses a workspace. Title matching is fuzzy, so an unscoped
// lookup let "ask the agent next to me" land on a same-named pane in a workspace
// the caller cannot see — and the caller had no way to tell it had happened.
// Everything in a workspace that can be delegated to, minus the caller itself.
// Terminals count only while a CLI agent is actually running in them — that is
// what rosterFor already decides (pty:agent), so a plain shell never appears.
// `cli` says which agent is behind the pane (a chat pane is Claude Code), so a
// caller putting a team together can tell one model from another. `replies` is
// whether riven_ask_agent will bring back its answer.
function agentList(ws: string, self: string | null): Array<{
  id: string
  title: string
  kind: RosterEntry['kind']
  cli: string | null
  busy: boolean
  status: RosterEntry['status']
  replies: boolean
  group?: string
  folder?: string
}> {
  // Which group each pane belongs to, so an agent can see the team it is in
  // rather than a flat list of everything open (and so it can name a group to
  // the group tools).
  const groups = useAgentGroups.getState().byWorkspace[ws] ?? []
  const groupOf = new Map<string, string>()
  for (const g of groups) for (const m of g.members) groupOf.set(m.chatKey, g.group)
  const roots = rootsOfWid(ws, useSession.getState().sessions)
  const multi = roots.length > 1
  return rosterFor(ws)
    .filter((e) => e.id !== self)
    .map((e) => ({
      id: e.id,
      title: e.title,
      kind: e.kind,
      cli: e.kind === 'chat' ? (loadPaneState(ws, e.id).cli === 'codex' ? 'codex' : 'claude') : e.agent ?? null,
      busy: e.busy,
      status: e.status,
      replies: e.kind === 'chat' ? true : !!e.replies,
      ...(groupOf.has(e.id) ? { group: groupOf.get(e.id) } : {}),
      // Which folder it works in, when the workspace has several: who to hand a
      // repo's work to.
      ...(multi ? { folder: rootOfPane(e.id) ?? roots[0] } : {})
    }))
}

// Match by exact id, then exact title, then a case-insensitive contains — the
// same ladder resolveAgent uses, but over the roster so terminals are eligible.
function resolveRosterAgent(ref: string, ws: string, self: string | null): RosterEntry | null {
  const list = rosterFor(ws).filter((e) => e.id !== self)
  const needle = ref.trim()
  return (
    list.find((e) => e.id === needle) ??
    list.find((e) => e.title === needle) ??
    list.find((e) => e.title.toLowerCase().includes(needle.toLowerCase())) ??
    null
  )
}

// Which group a pane belongs to, for the timeline (null outside any group).
function groupOfPane(ws: string, pane: string | null): string | null {
  if (!pane) return null
  for (const g of useAgentGroups.getState().byWorkspace[ws] ?? [])
    if (g.members.some((m) => m.chatKey === pane)) return g.group
  return null
}

function note(
  ws: string,
  kind: 'ask' | 'reply' | 'error' | 'roster',
  from: string,
  text: string,
  to?: string
): void {
  useGroupLog.getState().add({ ws, group: groupOfPane(ws, from) ?? groupOfPane(ws, to ?? null), kind, from, to, text })
}

async function askOneAgent(ref: string, message: string, wait: boolean, c: Ctx): Promise<string> {
  if (!c.ws) return unattributed(c)
  const entry = resolveRosterAgent(ref, c.ws, c.self)
  if (!entry) return `error: no agent matching "${ref}" in this workspace (see riven_agents)`

  // A CLI in a terminal is driven by typing at it. A PTY stream has no reply
  // boundary of its own, but a CLI that reports through hooks (Claude Code,
  // Codex) ends every turn with a Stop that carries its answer — so for those
  // the question gets its reply, like a chat pane, whichever model is behind
  // it. Anything else stays fire-and-forget. Writing into a running turn would
  // be read as an answer to whatever it is currently asking, so refuse rather
  // than corrupt it (the @mention path in the UI asks the user instead).
  if (entry.kind === 'terminal') {
    if (entry.busy)
      return `error: "${entry.title}" is mid-turn; its CLI would read this as an answer to what it is currently asking. Try again when riven_agents shows it idle.`
    // Text and Enter typed into a terminal run as a command if a shell is
    // what reads them, and nothing here can tell what is at the prompt right
    // now: the roster is brought up to date by events and a poll seconds
    // apart, so a CLI that just exited still reads as an idle agent. So this
    // is always asked about first, with the text shown. (A chat pane takes a
    // message as a message; that needs no asking.)
    const approved = (await askApproval(`에이전트가 터미널 "${entry.title}"에 입력하려 합니다. 허용할까요?`, message, c)) === APPROVE
    if (!approved) return `not sent: the user did not approve typing into "${entry.title}".`
    const replyP = wait && entry.replies ? terminalReply(entry.id, QUIET_LIMIT_MS, NO_REPLY) : null
    // Delivered the way a person types it: the text, a pause, then Enter as its
    // own write. `message + '\r'` in a single write left the message sitting
    // unsent in the CLI's input box — a TUI reading one burst that happens to end
    // in CR does not treat that CR as a keypress.
    //
    // Not a bracketed paste either: inside paste markers an ink app treats the
    // content as pasted rather than typed, and may then want a separate confirm.
    // Typing is the interaction we actually mean.
    //
    // Newlines collapse to spaces, because each one WOULD submit — a two-line
    // message would otherwise arrive as two half-questions.
    // The roster was read a moment ago (and a confirmation may have been
    // waited on since): the CLI can have exited by now, leaving its shell at
    // the prompt. Checked again right before the text, and before the Enter
    // that would make a shell run it.
    const agentThere = (): boolean => {
      const now = resolveRosterAgent(entry.id, c.ws as string, c.self)
      return !!now && now.id === entry.id && now.kind === 'terminal' && !now.busy
    }
    if (!agentThere()) return `error: "${entry.title}" no longer has an idle agent CLI at its prompt; nothing was typed. See riven_agents.`
    window.api.pty.write(entry.id, message.replace(/\r?\n/g, ' '))
    await sleep(120)
    if (!agentThere()) return `error: the agent CLI in "${entry.title}" went away while the message was being typed; it was not submitted.`
    window.api.pty.write(entry.id, '\r')
    if (!replyP)
      return `typed into "${entry.title}" (${entry.id}), ${
        wait ? "this terminal's CLI doesn't report its turns, so no reply is waited for" : 'async'
      }`
    return `[${entry.title}] ${await deliverReply(await replyP, entry.title, c)}`
  }

  const target = resolveAgent(entry.id, c.self ?? undefined, c.ws)
  if (!target)
    return `error: "${entry.title}" exists but its panel isn't mounted, so it cannot receive a message. Switch to that workspace and try again.`
  // Waiting on someone who is (directly or through others) waiting on you locks
  // both of you until the five-minute timeout, with nothing on screen saying so.
  const from = c.chatPane ?? c.self
  if (wait && from && wouldCycle(waitingOn, from, target.chatKey)) {
    note(c.ws, 'error', from, `순환 대기로 거절: ${target.getTitle()}`, target.chatKey)
    return `error: "${target.getTitle()}" is already waiting on you (directly or through another agent), so waiting for its answer would deadlock both of you. Answer the question you were asked first, or send this with wait=false.`
  }
  if (wait && from) addEdge(waitingOn, from, target.chatKey)
  note(c.ws, 'ask', from ?? 'agent', message, target.chatKey)
  const answer = askChatTurn(target, message, QUIET_LIMIT_MS, NO_REPLY).finally(() => {
    if (wait && from) dropEdge(waitingOn, from, target.chatKey)
  })
  void answer.then((reply) => note(c.ws as string, 'reply', target.chatKey, reply, from ?? undefined))
  if (!wait) {
    // Handed off from a chat pane: it runs in the background and its answer is
    // brought back when it lands. It used to be dropped — the caller was told
    // "(async)", promised to report back, and never heard another word.
    const caller = c.chatPane && resolveAgent(c.chatPane, undefined, c.ws) ? c.chatPane : null
    if (!caller) {
      void answer
      return `delegated to "${target.getTitle()}" (async, nothing will bring its answer back to you)`
    }
    const title = target.getTitle()
    const d = useDelegations.getState().start({ from: caller, to: target.chatKey, toTitle: title })
    void answer.then(async (reply) => {
      useDelegations.getState().finish(d.id)
      const body = await deliverReply(reply, title, c)
      const asked = message.length > 200 ? message.slice(0, 200) + '…' : message
      returnToCaller(
        caller,
        wakeText(title, asked, body),
        `${title} · ${fmtElapsed(Date.now() - d.startedAt)}`
      )
    })
    return `delegated to "${title}", running in the background. Its answer will be delivered to you automatically as a new turn when it finishes; do not poll for it or ask it for a report. Carry on, or end your turn.`
  }
  return `[${target.getTitle()}] ${await deliverReply(await answer, target.getTitle(), c)}`
}


const fmtElapsed = (ms: number): string => {
  const sec = Math.round(ms / 1000)
  return sec < 60 ? `${sec}초` : sec < 3600 ? `${Math.floor(sec / 60)}분 ${sec % 60}초` : `${Math.floor(sec / 3600)}시간 ${Math.floor((sec % 3600) / 60)}분`
}

/**
 * A delegated answer as it goes back to the caller: whole when it is short,
 * otherwise its head plus where to find the rest (a note, written here). The
 * group log keeps the full answer either way — it is the caller's context that
 * is being protected, not the record.
 */
async function deliverReply(reply: string, from: string, c: Ctx): Promise<string> {
  const { head, clipped } = clipText(reply, REPLY_CAP)
  if (!clipped) return reply
  let note: string | null = null
  if (c.ws) {
    try {
      const at = new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })
      note = await window.api.notes.write(pathOf(c.ws), null, `${from}의 답변 (${at})`, reply)
      notesChanged()
    } catch {
      note = null
    }
  }
  return `${head}\n\n${clipNotice(reply.length, head.length, note)}`
}

async function askAgent(args: Args, c: Ctx): Promise<string> {
  return askOneAgent(s(args.agent), s(args.message), args.wait !== false, c)
}
async function askAgents(args: Args, c: Ctx): Promise<string> {
  const tasks = Array.isArray(args.tasks) ? (args.tasks as Array<Record<string, unknown>>) : []
  if (!tasks.length) return 'error: tasks is required'
  const wait = args.wait !== false
  const results = await Promise.all(
    tasks.map((tk) => askOneAgent(s(tk.agent), s(tk.message), wait, c))
  )
  return results.join('\n\n')
}
// One message to the whole team.
//
// Every member had to be listed by hand (riven_ask_agents with one entry each),
// which means the lead has to know who is in the group — the thing it could not
// see. With the roster wired up the group itself is the address: each member is
// asked in parallel (one at a time per pane, so nobody's turn is interrupted),
// and the answers come back together.
async function groupBroadcast(args: Args, c: Ctx): Promise<string> {
  const group = s(args.group)
  const message = s(args.message)
  if (!c.ws) return unattributed(c)
  if (!message) return 'error: message is required'
  const roster = useAgentGroups.getState().byWorkspace[c.ws]?.find((g) => g.group === group)
  if (!roster) return `error: no group "${group}" in this workspace (see riven_agents)`
  const wait = args.wait !== false
  // Never to itself: a member broadcasting to its own group would be asking
  // itself a question and waiting for the answer.
  const targets = roster.members.filter((m) => m.chatKey !== (c.chatPane ?? c.self))
  if (!targets.length) return `error: group "${group}" has nobody else in it`
  useGroupLog.getState().add({
    ws: c.ws,
    group,
    kind: 'ask',
    from: c.chatPane ?? 'agent',
    text: `[전체] ${message}`
  })
  const answers = await Promise.all(targets.map((m) => askOneAgent(m.chatKey, message, wait, c)))
  return answers.join('\n\n')
}

// ---------------------------------------------------------------------------
// The goal board (see docs/agent-collab.md)
// ---------------------------------------------------------------------------

// The team's shared list of work: what is left of the goal, and who has what.
// The caller's team is the one its pane is on, so there is nothing to address.
function teamTasks(args: Args, c: Ctx): string {
  if (!c.ws) return unattributed(c)
  const me = c.self ?? c.pane
  const team = me ? teamOfPane(c.ws, me) : null
  if (!me || !team) return 'error: this pane is on no team (a team is made in riven by tying panes together)'
  const nameOf = (key: string): string => (key === 'user' ? 'user' : (team.members.find((m) => m.chatKey === key)?.name ?? key))
  const tasks = [...(team.tasks ?? [])]
  const action = s(args.action) || 'list'
  const patch = useAgentGroups.getState().patchGroup
  const find = (): TeamTask | undefined => tasks.find((t) => t.id === s(args.id).replace(/^#/, ''))
  const show = (list: TeamTask[], goal = team.goal): string =>
    `goal: ${goal?.trim() || '(not set)'}\n` + (list.length ? list.map((t) => taskLine(t, nameOf) + (t.note ? ` => ${t.note}` : '')).join('\n') : '(no tasks)')
  if (action === 'list') return show(tasks)
  if (action === 'goal') {
    const goal = s(args.text).trim()
    if (!goal) return 'error: text is required'
    patch(c.ws, team.group, { goal })
    note(c.ws, 'roster', me, `목표: ${goal}`)
    return show(tasks, goal)
  }
  if (action === 'add') {
    const text = s(args.text).trim()
    if (!text) return 'error: text is required'
    const id = String(tasks.reduce((n, t) => Math.max(n, Number(t.id) || 0), 0) + 1)
    tasks.push({ id, text, status: 'todo', by: me, at: Date.now() })
    patch(c.ws, team.group, { tasks })
    return show(tasks)
  }
  const task = find()
  if (!task) return `error: no task ${s(args.id) || '(id missing)'}\n${show(tasks)}`
  const i = tasks.indexOf(task)
  if (action === 'claim') tasks[i] = { ...task, status: 'doing', owner: me }
  else if (action === 'done') tasks[i] = { ...task, status: 'done', owner: task.owner ?? me, ...(s(args.note).trim() ? { note: s(args.note).trim().slice(0, 300) } : {}) }
  else return 'error: action is one of list | goal | add | claim | done'
  patch(c.ws, team.group, { tasks })
  if (action === 'done') note(c.ws, 'roster', me, `완료 #${task.id}: ${task.text.slice(0, 80)}`)
  return show(tasks)
}

// Members are named on the board by their group name, not their pane key.
function memberNamer(ws: string, group: string): (key: string) => string {
  const roster = useAgentGroups.getState().byWorkspace[ws]?.find((g) => g.group === group)
  return (key) => (key === 'user' ? '사용자' : roster?.members.find((m) => m.chatKey === key)?.name ?? key.slice(0, 9))
}

function goalStart(args: Args, c: Ctx): string {
  const group = s(args.group)
  const goal = s(args.goal)
  const doneWhen = s(args.done_when)
  const artifact = s(args.artifact)
  if (!c.ws) return unattributed(c)
  if (!goal) return 'error: goal is required'
  if (!doneWhen) return 'error: done_when is required, the team has to know what "finished" looks like'
  const roster = useAgentGroups.getState().byWorkspace[c.ws]?.find((g) => g.group === group)
  if (!roster) return `error: no group "${group}" in this workspace (see riven_agents)`
  const id = useGoals.getState().start({
    ws: c.ws,
    group,
    goal,
    doneWhen,
    ...(artifact ? { artifact } : {})
  })
  note(c.ws, 'roster', c.chatPane ?? 'agent', `목표 시작: ${goal}`)
  return `goal ${id} started for group "${group}". Give the team a round with riven_goal_round(goal_id, ask, kind), read the board with riven_goal_state(goal_id), and close it with riven_goal_finish(goal_id, summary) when "${doneWhen}" holds.`
}

function goalState(args: Args, c: Ctx): string {
  const goal = findGoal(s(args.goal_id))
  if (!goal) return `error: no goal ${s(args.goal_id)}`
  if (!c.ws) return unattributed(c)
  const roster = useAgentGroups.getState().byWorkspace[goal.ws]?.find((g) => g.group === goal.group)
  const members = (roster?.members ?? []).map((m) => `${m.name} (${m.chatKey})`).join(', ')
  return `${boardText(goal, memberNamer(goal.ws, goal.group), BOARD_CAP)}\n\n멤버: ${members || '(없음)'}\n쓴 턴: ${goal.turns}`
}

function goalPost(args: Args, c: Ctx): string {
  const goal = findGoal(s(args.goal_id))
  if (!goal) return `error: no goal ${s(args.goal_id)}`
  const text = s(args.text)
  if (!text) return 'error: text is required'
  const kind = (s(args.kind) || 'note') as PostKind
  useGoals.getState().post(goal.id, { round: goal.round, by: c.chatPane ?? 'agent', kind, text })
  return `posted to goal ${goal.id} (round ${goal.round}, ${kind})`
}

function goalFinish(args: Args, c: Ctx): string {
  const goal = findGoal(s(args.goal_id))
  if (!goal) return `error: no goal ${s(args.goal_id)}`
  const summary = s(args.summary)
  if (!summary) return 'error: summary is required, the conclusion is the point of the goal'
  // The user stopping a goal is the end of it; an agent must not quietly reopen
  // that as "converged" afterwards.
  if (goal.status !== 'open') return `error: goal ${goal.id} is already ${goal.status}`
  useGoals.getState().post(goal.id, { round: goal.round, by: c.chatPane ?? 'agent', kind: 'summary', text: summary })
  useGoals.getState().finish(goal.id, summary)
  note(goal.ws, 'roster', c.chatPane ?? 'agent', `목표 종료(${goal.round}라운드 · ${goal.turns}턴): ${summary}`)
  // Only a goal that asked for a file gets one: a doc per goal would litter the
  // repository with drafts nobody asked to keep.
  if (goal.artifact) {
    const body = `# ${goal.goal}\n\n${summary}\n\n---\n\n${boardText(goal, memberNamer(goal.ws, goal.group))}\n`
    void docWrite({ path: goal.artifact, body, overwrite: true }, { ...c, ws: goal.ws })
    return `goal ${goal.id} closed and written to ${goal.artifact}`
  }
  return `goal ${goal.id} closed after ${goal.round} rounds (${goal.turns} turns)`
}

// One round: the same question to every member, each answer posted to the board.
//
// This is the whole loop in one tool call — easy for a lead to drive, and easy
// for the user to read as "round 3 cost 3 turns". Nothing caps how many rounds
// a goal may have (by decision): the panel shows what it is spending and the
// stop button ends it.
async function goalRound(args: Args, c: Ctx): Promise<string> {
  const goal = findGoal(s(args.goal_id))
  if (!goal) return `error: no goal ${s(args.goal_id)}`
  if (goal.status !== 'open') return `error: goal ${goal.id} is ${goal.status}`
  if (!c.ws) return unattributed(c)
  const ask = s(args.ask)
  if (!ask) return 'error: ask is required'
  const kind = (s(args.kind) || 'note') as PostKind
  const roster = useAgentGroups.getState().byWorkspace[goal.ws]?.find((g) => g.group === goal.group)
  if (!roster?.members.length) return `error: group "${goal.group}" has no members`
  // The asker does not answer its own round; with exclude_author the round is
  // about reading OTHER people's posts (a critique round), so anyone who has not
  // posted yet has nothing to react to.
  const excludeAuthor = args.exclude_author === true
  const targets = roster.members.filter((m) => {
    if (m.chatKey === (c.chatPane ?? c.self)) return false
    if (excludeAuthor && !goal.posts.some((p) => p.by === m.chatKey)) return false
    return true
  })
  if (!targets.length) return 'error: nobody to ask in this round'

  const round = useGoals.getState().openRound(goal.id)
  const namer = memberNamer(goal.ws, goal.group)
  useGroupLog.getState().add({
    ws: goal.ws,
    group: goal.group,
    kind: 'ask',
    from: c.chatPane ?? 'agent',
    text: `라운드 ${round} (${kind}) · ${targets.length}명 × 1턴: ${ask}`
  })

  // Every member gets the board as context, so nobody has to be told what the
  // others said — that relaying is what used to cost a second telling and lose
  // whatever it summarised. Only what it has not been sent yet, though: see
  // boardUpdateFor.
  const current = findGoal(goal.id) ?? goal
  const answers = await Promise.all(
    targets.map(async (m) => {
      const { text: board, lastId } = boardUpdateFor(current, m.chatKey, namer)
      useGoals.getState().markSent(goal.id, m.chatKey, lastId)
      const reply = await askOneAgent(
        m.chatKey,
        `[목표판 ${goal.id} · 라운드 ${round} · ${kind}]\n${board}\n\n---\n${ask}`,
        true,
        c
      )
      useGoals.getState().addTurns(goal.id, 1)
      const text = reply.replace(/^\[[^\]]*\]\s*/, '')
      useGoals.getState().post(goal.id, { round, by: m.chatKey, kind, text })
      // What goes back to the lead is what went on the board (post-sized), not
      // the whole answer — the board is where the rest of the round lives.
      return `${namer(m.chatKey)}: ${clipPost(text)}`
    })
  )
  const after = findGoal(goal.id)
  return `round ${round} (${kind}), ${targets.length} answers, ${after?.turns ?? 0} turns spent on this goal so far.\n\n${answers.join('\n\n')}`
}

// A team an agent makes gets its own colour, as one tied by hand does.
function newTeam(ws: string, group: string, member: Parameters<ReturnType<typeof useAgentGroups.getState>['createGroup']>[2][number]): void {
  const st = useAgentGroups.getState()
  const color = nextTeamColor(st.byWorkspace[ws] ?? [])
  st.createGroup(ws, group, [member])
  st.patchGroup(ws, group, { color })
}
function groupAddAgent(args: Args, c: Ctx): string {
  const name = s(args.name)
  // `pane` adopts an agent that is already open — including a CLI running in a
  // riven terminal, which could always be delegated to but could not be part of
  // a team. Nothing is spawned; the pane keeps its conversation.
  const adopt = s(args.pane)
  if (adopt) {
    if (!c.ws) return unattributed(c)
    const entry = resolveRosterAgent(adopt, c.ws, c.self)
    if (!entry) return `error: no open agent matching "${adopt}" in this workspace (see riven_agents)`
    const group = s(args.group) || 'group'
    const groups = useAgentGroups.getState()
    const existing = groups.byWorkspace[c.ws]?.find((g) => g.group === group)
    if (existing?.members.some((m) => m.chatKey === entry.id))
      return `error: "${entry.title}" is already in "${group}"`
    const member = {
      name: name || entry.title.split(' · ')[0].slice(0, 24),
      persona: s(args.persona) || null,
      model: 'default',
      parent: null as number | null,
      chatKey: entry.id
    }
    if (!existing) newTeam(c.ws, group, member)
    else groups.addMember(c.ws, group, { ...member, parent: 0 })
    note(c.ws, 'roster', c.chatPane ?? 'agent', `그룹 "${group}"에 기존 에이전트 "${member.name}" 추가`, entry.id)
    return `adopted "${entry.title}" (${entry.kind}) into group "${group}" as "${member.name}"`
  }
  const persona = s(args.persona)
  const model = s(args.model)
  const parent = s(args.parent)
  // The teammate's role goes in as its SYSTEM prompt, on the requested model so
  // a team can mix models (engineering: opus architect + sonnet coder). It used
  // to be sent as the first chat message, which spent a whole turn on "OK, I'll
  // be that" — and a question asked right after landed behind that turn and got
  // its answer back instead. `parent` is recorded so it knows who it reports to.
  const lines: string[] = []
  if (persona) lines.push(`[역할] ${persona}`)
  if (name) lines.push(`[이름] ${name}`)
  if (parent) lines.push(`[보고 대상] ${parent}`)
  const role = lines.length ? lines.join('\n') : undefined
  // Open the teammate BESIDE the pane that asked for it, IN the caller's
  // workspace — `refId` only picks a neighbour within a dock, so without naming
  // the workspace the pane still materialised in whichever dock was on screen.
  // `inactive` so the asking pane (where the user may be typing) keeps focus.
  if (!c.ws) return unattributed(c)
  if (!callerApi(c)) return notMounted(c)
  const cli = chatCli(args.agent)
  if (typeof cli !== 'string') return cli.error
  const id = addChat(
    undefined,
    'right',
    model || undefined,
    c.chatPane ?? undefined,
    name || undefined,
    true,
    undefined,
    role,
    c.ws,
    cli
  )
  // Record it in the roster the PANEL draws from. Without this an agent-built
  // team existed only as loose panes: the org chart never showed it, and the
  // group tools had no members to act on.
  const group = s(args.group) || 'group'
  const member = {
    name: name || persona || 'chat',
    persona: persona || null,
    model: model || 'default',
    parent: null as number | null,
    chatKey: id
  }
  const groups = useAgentGroups.getState()
  const existing = groups.byWorkspace[c.ws]?.find((g) => g.group === group)
  if (!existing) {
    newTeam(c.ws, group, member)
  } else {
    // "Reports to" is an index into the member list, so resolve the name here.
    const at = parent ? existing.members.findIndex((m) => m.name === parent) : -1
    groups.addMember(c.ws, group, { ...member, parent: at >= 0 ? at : 0 })
  }
  note(c.ws, 'roster', c.chatPane ?? 'agent', `그룹 "${group}"에 "${member.name}" 추가`, id)
  return `added agent "${member.name}" to group "${group}" (${cli}${
    model && model !== 'default' ? ` · ${model}` : ''
  }) id=${id}`
}
async function confirmAsk(question: string, c: Ctx): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const id = Math.random().toString(36).slice(2)
    // Answered once, by whichever comes first. The call going away (cancelled,
    // timed out) is a "no": what it asked about ran all the same when someone
    // clicked yes on the card it left behind.
    let done = false
    const settle = (ok: boolean): void => {
      if (done) return
      done = true
      resolve(ok)
    }
    useAskUser.getState().enqueue({
      id,
      chatKey: c.chatPane,
      question,
      options: ['예', '아니오'],
      resolve: (choice) => settle(choice === '예')
    })
    c.onCancel?.(() => {
      settle(false)
      useAskUser.getState().expire(id)
    })
  })
}
// Taking a pane off a team leaves the pane open, as it does in the UI: a team
// is laid over panes, so undoing it must not cost anyone their conversation.
// `close` is the old behaviour (the pane goes too) and still asks first.
async function groupRemoveAgent(args: Args, c: Ctx): Promise<string> {
  const name = s(args.name)
  const group = s(args.group)
  if (!c.ws) return unattributed(c)
  const teams = useAgentGroups.getState().byWorkspace[c.ws] ?? []
  // Within the team when one is named: two teams can both have a "reviewer".
  const named = group ? teams.find((g) => g.group === group) : null
  if (group && !named) return `error: no team "${group}" in this workspace`
  const hit = (named ? [named] : teams)
    .flatMap((g) => g.members.map((m) => ({ g, m })))
    .find(({ m }) => m.name === name || m.chatKey === name)
  // A name the roster does not know may still be a pane's title.
  const key = hit?.m.chatKey ?? resolveAgent(name, undefined, c.ws)?.chatKey
  const roster = hit?.g ?? (key ? teamOfPane(c.ws, key) : null)
  if (!key || !roster) return `error: no team member matching "${name}"${group ? ` in team "${group}"` : ' in this workspace'}`
  const label = hit?.m.name ?? name
  if (args.close === true) {
    if (!(await confirmAsk(`"${label}" 에이전트를 닫을까요?`, c))) return 'the user declined'
    // Resolve the dock from the ctx captured at call time. Reading it here from a
    // shared "current caller" was the bug: the confirmation above can sit for
    // minutes, and any other agent's tool call in that window retagged it.
    const api = callerApi(c)
    if (!api) return notMounted(c)
    const panel = api.getPanel(key)
    if (panel) api.removePanel(panel)
  }
  const last = roster.members.length <= 2
  leaveTeam(c.ws, key)
  note(c.ws, 'roster', c.chatPane ?? 'agent', `팀 "${roster.group}"에서 "${label}" 제외`, key)
  return (
    `took "${label}" off team "${roster.group}"` +
    (args.close === true ? ' and closed its pane' : ' (its pane stays open)') +
    (last ? `; a team of one is no team, so "${roster.group}" is disbanded` : '')
  )
}
async function groupDelete(args: Args, c: Ctx): Promise<string> {
  const group = s(args.group)
  if (!c.ws) return unattributed(c)
  const roster = useAgentGroups.getState().byWorkspace[c.ws]?.find((g) => g.group === group)
  if (!roster) return `error: no team "${group}" in this workspace (see riven_agents)`
  let n = 0
  if (args.close === true) {
    if (!(await confirmAsk(`팀 "${group}"의 에이전트 ${roster.members.length}개를 닫을까요?`, c)))
      return 'the user declined'
    const api = callerApi(c)
    if (!api) return notMounted(c)
    // ONLY this team's panes: other agents and the user's own conversations stay.
    for (const m of roster.members) {
      const panel = api.getPanel(m.chatKey)
      if (panel) {
        api.removePanel(panel)
        n++
      }
    }
  }
  useAgentGroups.getState().deleteGroup(c.ws, group)
  note(c.ws, 'roster', c.chatPane ?? 'agent', `팀 "${group}" 해체`)
  return args.close === true
    ? `disbanded team "${group}" (${n} agents closed)`
    : `disbanded team "${group}" (its ${roster.members.length} panes stay open)`
}
// Rename a team or hand its lead to another member. Nothing is asked of the
// user: both are undone as easily as they are done.
function teamUpdate(args: Args, c: Ctx): string {
  if (!c.ws) return unattributed(c)
  const st = useAgentGroups.getState()
  const teams = st.byWorkspace[c.ws] ?? []
  const me = c.self ?? c.pane
  const want = s(args.team)
  const team = want ? teams.find((g) => g.group === want) : me ? teamOfPane(c.ws, me) : null
  if (!team) return want ? `error: no team "${want}" in this workspace (see riven_agents)` : 'error: this pane is on no team; name one with `team`'
  const lead = s(args.lead)
  const name = s(args.name).trim()
  if (!lead && !name) return 'error: give `name` (the new team name) and/or `lead` (the member to lead)'
  const done: string[] = []
  if (lead) {
    const m = team.members.find((x) => x.name === lead || x.chatKey === lead) ??
      team.members.find((x) => x.chatKey === resolveAgent(lead, undefined, c.ws)?.chatKey)
    if (!m) return `error: no member matching "${lead}" in team "${team.group}" (members: ${team.members.map((x) => x.name).join(', ')})`
    if (team.members[0].chatKey !== m.chatKey) {
      st.setLead(c.ws, team.group, m.chatKey)
      note(c.ws, 'roster', c.chatPane ?? 'agent', `팀 "${team.group}"의 리드: ${m.name}`, m.chatKey)
    }
    done.push(`lead is "${m.name}"`)
  }
  let group = team.group
  if (name && name !== team.group) {
    if (teams.some((g) => g.group === name)) return `error: a team named "${name}" already exists${done.length ? ` (${done.join(', ')})` : ''}`
    st.renameGroup(c.ws, team.group, name)
    note(c.ws, 'roster', c.chatPane ?? 'agent', `팀 이름: "${team.group}" → "${name}"`)
    done.push(`renamed to "${name}"`)
    group = name
  }
  return `team "${group}": ${done.join(', ') || 'unchanged'}`
}
async function startPipeline(args: Args, c: Ctx): Promise<string> {
  const name = s(args.name)
  const task = s(args.task)
  const stages = Array.isArray(args.stages) ? (args.stages as Array<Record<string, unknown>>) : []
  if (!stages.length) return 'error: stages is required'
  if (!c.ws) return unattributed(c)
  if (!callerApi(c)) return notMounted(c)
  let carry = task
  const out: string[] = []
  // Lay stage panes out in a row beside the pane that started the pipeline, each
  // next to the previous — and all of them in the CALLER's workspace, so a
  // pipeline started by a background agent doesn't build itself on screen.
  let ref = c.chatPane ?? undefined
  for (const st of stages) {
    const stageName = s(st.name)
    const instruction = s(st.instruction)
    const stageAgent = s(st.agent)
    const stageModel = s(st.model)
    // Reuse an existing agent if the stage names one; otherwise spawn a fresh pane
    // for the stage (on its own model if given).
    let target = stageAgent ? resolveAgent(stageAgent, undefined, c.ws) : null
    if (!target) {
      const id = addChat(
        undefined,
        'right',
        stageModel || undefined,
        ref,
        stageName || undefined,
        true,
        undefined,
        undefined,
        c.ws
      )
      ref = id // next stage opens beside this one
      await sleep(400) // let the new pane register as an agent
      const roster = listAgents(c.ws)
      target =
        resolveAgent(id, undefined, c.ws) ??
        resolveAgent(roster[roster.length - 1]?.id ?? '', undefined, c.ws)
    }
    if (!target) return `error: could not open a pane for stage "${stageName}"`
    const prompt = `${instruction ? instruction + '\n\n' : ''}[이전 단계 산출물]\n${carry}`
    carry = await askChatTurn(target, prompt, QUIET_LIMIT_MS, '(stage went quiet)')
    out.push(`## ${stageName}\n${carry}`)
  }
  return `pipeline "${name}" done:\n\n${out.join('\n\n')}`
}

// Exported for dev/e2e only: lets a test drive a tool call exactly as an agent
// would (same dispatch, same caller attribution) without standing up an MCP
// client and its per-run token.
export function __devDispatch(tool: string, args: Args, caller: Caller): Promise<string> {
  return dispatch(tool, args, caller)
}

async function dispatch(tool: string, args: Args, caller: Caller): Promise<string> {
  // Resolved once, here, and passed down. Nothing below re-derives the caller,
  // so an await inside a tool cannot pick up a different agent's attribution.
  const c = { ...resolveCtx(caller), onCancel: caller.onCancel }
  switch (tool) {
    // Internal: the person's confirmation before a database write or a tool
    // that reaches outside riven (mcp::asks_first). Not an agent tool.
    case 'confirm':
      return s(args.title) ? askApproval(s(args.title), s(args.question), c) : confirmDb(args, caller.onCancel)
    case 'riven_open_file':
      return openFile(args, c)
    case 'riven_panels':
      return listPanels(c)
    case 'riven_open_panel':
      return openPanel(args, c)
    case 'riven_close_panel':
      return closePanel(args, c)
    case 'riven_workspaces':
      return listWorkspaces()
    case 'riven_open_workspace':
      return openWorkspace(args)
    case 'riven_add_root':
      return changeRoots(args, c, true)
    case 'riven_remove_root':
      return changeRoots(args, c, false)
    case 'riven_open_browser':
      return browserOpen({ url: args.url }, c)
    case 'riven_browser_open':
      return browserOpen(args, c)
    case 'riven_browser_state':
      return browserStateText(c)
    case 'riven_browser_tab':
      return browserTab(args, c)
    case 'riven_browser_go':
      return browserGo(args, c)
    case 'riven_browser_wait':
      return browserWait(args, c)
    case 'riven_browser_read': {
      const sel = s(args.selector)
      const html = !!args.html
      if (args.outline) return browserEval(pageCall(pageOutline, sel, 400), c)
      const code = sel
        ? `(()=>{const el=document.querySelector(${JSON.stringify(sel)});return el?(${html}?el.outerHTML:(el.innerText??el.textContent??'')):'(no match)'})()`
        : `(${html}?document.documentElement.outerHTML:(document.body?document.body.innerText:''))`
      return browserEval(code, c)
    }
    case 'riven_browser_click': {
      const sel = s(args.selector)
      if (!sel) return 'error: selector is required'
      return browserEval(pageCall(pageClick, sel), c, true)
    }
    case 'riven_browser_fill': {
      const sel = s(args.selector)
      if (!sel) return 'error: selector is required'
      return browserEval(pageCall(pageFill, sel, s(args.value), !!args.submit), c, !!args.submit)
    }
    case 'riven_browser_scroll':
      return browserEval(pageCall(pageScroll, s(args.selector), typeof args.y === 'number' ? args.y : null), c)
    case 'riven_browser_logs':
      return browserLogs(args, c)
    case 'riven_browser_eval':
      return browserEval(s(args.js), c)
    case 'riven_note_list':
      return noteList(c)
    case 'riven_note_read':
      return noteRead(args, c)
    case 'riven_schedule_add':
    case 'riven_schedule_list':
      return scheduleTool(tool, args)
    case 'riven_note_write':
      return noteWrite(args, c)
    case 'riven_note_append':
      return noteAppend(args, c)
    case 'riven_doc_write':
      return docWrite(args, c)
    case 'riven_note_save_file':
      return noteSaveFile(args, c)
    case 'riven_agents':
      // Only this workspace's agents: listing panes the caller must not delegate
      // to only invites it to try. The ROSTER is the source, not the chat
      // controller registry — a CLI running in a riven terminal is an agent you
      // can delegate to, and it was invisible here.
      return c.ws ? JSON.stringify(agentList(c.ws, c.self)) : unattributed(c)
    case 'riven_ask_agent':
      return askAgent(args, c)
    case 'riven_ask_agents':
      return askAgents(args, c)
    case 'riven_group_add_agent':
      return groupAddAgent(args, c)
    case 'riven_group_remove_agent':
      return groupRemoveAgent(args, c)
    case 'riven_group_delete':
      return groupDelete(args, c)
    case 'riven_group_broadcast':
      return groupBroadcast(args, c)
    case 'riven_team_tasks':
      return teamTasks(args, c)
    case 'riven_team_update':
      return teamUpdate(args, c)
    case 'riven_goal_start':
      return goalStart(args, c)
    case 'riven_goal_state':
      return goalState(args, c)
    case 'riven_goal_post':
      return goalPost(args, c)
    case 'riven_goal_round':
      return goalRound(args, c)
    case 'riven_goal_finish':
      return goalFinish(args, c)
    case 'riven_start_pipeline':
      return startPipeline(args, c)
    case 'riven_screenshot': {
      // With a url: go there and wait for the page, as riven_browser_open does.
      // It used to wait a flat 500ms, which caught the previous page (or a
      // blank one) whenever the new one took longer.
      const b = args.url ? await browserLoad(c, s(args.url), false) : await ensureBrowser(c)
      if (typeof b === 'string') return b
      const tab = tabOf(b.ws, b.tabId)
      if (tab && !tab.view)
        return 'error: no page is open in this tab (pass a url, or use riven_browser_open)'
      if (tab?.loading) await watchLoad(b.ws, b.tabId).done()
      // One paint after load, so the capture is not of a half-drawn page.
      await sleep(250)
      const dataUrl = await window.api.browser.capture(b.tabId)
      if (!dataUrl) return 'error: capture failed'
      return window.api.bridge.saveCapture(pathOf(b.ws), dataUrl)
    }
    default:
      return `error: riven tool "${tool}" is not available in this build yet`
  }
}

// Wire the main→renderer tool bridge. Call once at app start. Returns a disposer.
export function registerMcpToolHandler(): () => void {
  // Cancellers for calls still in flight, so main can tell the UI to stop
  // waiting when the agent behind a blocking tool hangs up.
  // Every one a call registered: riven_ask_agents can be waiting on several
  // confirmations at once, and keeping the last alone left the others open
  // and answerable after the call was gone.
  const cancels = new Map<string, Array<() => void>>()
  const offInvoke = window.api.mcp.onInvoke((e) => {
    dispatch(e.tool, e.args, {
      key: e.key,
      cwd: e.cwd,
      onCancel: (fn) => cancels.set(e.id, [...(cancels.get(e.id) ?? []), fn])
    })
      .then((result) => window.api.mcp.result(e.id, result))
      .catch((err) =>
        window.api.mcp.result(e.id, `error: ${err instanceof Error ? err.message : String(err)}`)
      )
      .finally(() => cancels.delete(e.id))
  })
  const offCancel = window.api.mcp.onCancel(({ id }) => {
    for (const fn of cancels.get(id) ?? []) fn()
    cancels.delete(id)
  })
  return () => {
    offInvoke()
    offCancel()
  }
}
