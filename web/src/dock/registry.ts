import type { DockviewApi } from 'dockview'
import { t } from '../i18n'
import { isPaneBusy } from '../state/workspaceStatus'
import { focusPane, focusEditor, requestPaneFocusOnOpen } from '../keybindings/focus'
import { getSettings } from '../state/settings'
import { useSession, setPaneState, clearPaneState, widForPane, flushSessionSaveSync } from '../state/session'
import { renameAgent, getAgentStatus, setAgentStatus } from '../state/agents'
import { useAgentGroups } from '../state/agentGroups'
import { useRoster, markPaneSeen } from '../state/roster'
import { splitPrimaryRight } from '../state/editorSplit'

// Is an agent mid-turn in this pane? Chat panes and terminals both count: the
// roster carries the live flag for either, and the pane's own controller knows
// about a turn that started in this window.
export function paneIsRunning(panelId: string): boolean {
  if (useRoster.getState().live[panelId]?.busy) return true
  if (panelId.startsWith('chat-')) return getAgentStatus(panelId) === 'busy'
  if (panelId.startsWith('term-')) {
    const paneId = Number(panelId.slice('term-'.length))
    return Number.isFinite(paneId) && isPaneBusy(paneId)
  }
  return false
}

// Confirm before closing a pane whose agent is still working — closing it stops
// that work, and a turn you forgot about is exactly the one you don't want to
// lose. Returns true when it's OK to proceed.
export function confirmPaneClose(panelId: string): boolean {
  if (!paneIsRunning(panelId)) return true
  // Someone who closes busy panes deliberately, every day, should be able to
  // stop being asked. The work still stops — this is about the dialog.
  if (!getSettings().confirmCloseBusy) return true
  return window.confirm(t('pane.closeBusyConfirm'))
}

// The same question for a group / workspace: asked ONCE, naming how many.
export function confirmPanesClose(panelIds: string[]): boolean {
  const running = panelIds.filter(paneIsRunning).length
  if (running === 0) return true
  if (!getSettings().confirmCloseBusy) return true
  return window.confirm(t('pane.closeBusyMany', { n: running }))
}

/** @deprecated use confirmPaneClose */
export const confirmTerminalClose = confirmPaneClose

// Points at the active workspace's dockview instance so global toolbar buttons
// and keybindings can add terminals / focus singleton panels.

let activeApi: DockviewApi | null = null
export function setActiveApi(api: DockviewApi | null): void {
  activeApi = api
}
export function getActiveApi(): DockviewApi | null {
  return activeApi
}

// Which workspace a dockview instance belongs to, so a tab header (which only has
// its containerApi) can resolve its own workspace — needed to store per-tab colour
// under the correct workspace (singleton panel ids like 'git' repeat per workspace).
const apiWorkspace = new WeakMap<DockviewApi, string>()
// Reverse lookup: a workspace's dockview instance. Lets an agent act on ITS OWN
// workspace (open a panel/file/browser tab) instead of whatever the user happens
// to be looking at. Undefined when that workspace isn't currently mounted (the
// mounted set is bounded by an LRU).
const apiByWorkspace = new Map<string, DockviewApi>()
export function registerApiWorkspace(api: DockviewApi, wid: string): void {
  apiWorkspace.set(api, wid)
  apiByWorkspace.set(wid, api)
}
export function unregisterApiWorkspace(wid: string): void {
  apiByWorkspace.delete(wid)
}
export function getApiFor(wid: string | null | undefined): DockviewApi | null {
  return wid ? (apiByWorkspace.get(wid) ?? null) : null
}

// The dock a panel-creating call should act on. With no `wid` this is the
// workspace on screen (a toolbar button, a keybinding — the user is looking at
// it). With a `wid` it is THAT workspace's dock, which is what an agent-driven
// call must use: a background agent opening a panel must not have it appear on
// top of whatever the user is doing. Null when the workspace isn't mounted
// (the mounted set is LRU-bounded), so callers report that instead of falling
// back to the visible dock.
//
// Deliberately does NOT require a resolved workspace id for the visible case:
// opening a terminal or a singleton panel only needs a dock, and demanding a
// workspace here would silently turn ⌘T into a no-op whenever `activeWorkspace`
// lags the mounted dock.
function dockFor(wid?: string | null): DockviewApi | null {
  if (wid) return apiByWorkspace.get(wid) ?? null
  return activeApi
}
// Same, for the callers that additionally need the workspace id (to seed pane
// state under it). Null when there is no workspace to attribute the pane to.
function dockAndWidFor(wid?: string | null): { api: DockviewApi; wid: string } | null {
  const w = wid ?? useSession.getState().activeWorkspace
  const api = dockFor(wid)
  return api && w ? { api, wid: w } : null
}
export function widForApi(api: DockviewApi | null | undefined): string | null {
  return (api && apiWorkspace.get(api)) ?? null
}

// Set a tab's colour override (any panel, not just chat). Persisted in the pane
// tree under the panel's workspace; a null/AVATAR_NONE spec clears/greys it.
export function setTabColor(wid: string, panelId: string, spec: string | null): void {
  setPaneState(wid, panelId, { avatar: spec })
  window.dispatchEvent(new CustomEvent('riven:chatavatar', { detail: panelId }))
}

// Pane ids double as GLOBAL localStorage keys (chatlog:, chatsession:, chatagent:, …)
// and main-process session keys. They must therefore be unique across EVERY pane, every
// workspace, and every restart — otherwise a new pane inherits a dead pane's
// transcript/session.
//
// The counter below was supposed to guarantee that, and does not: it lives in
// localStorage, which is per renderer ORIGIN, while pane state lives in sessions.json,
// which is shared. A dev build (localhost:5173) and a packaged one (file://) therefore
// keep separate counters over one shared state file — observed handing out chat-52 when
// chat-52's session was still on disk, and the new pane opened that stranger's
// conversation. Clearing site data or copying a profile does the same.
//
// So: new CHAT panes get a uuid (see newChatKey) and can never collide. Terminals keep
// the counter — their ids are parsed as numbers by the terminal context bus — but the
// counter is now also seeded from every id the session tree remembers, not just the
// mounted layout (see bumpPaneSeq's caller in App.tsx).
const SEQ_KEY = 'paneSeq:v1'
let seq = (() => {
  try {
    const n = Number(localStorage.getItem(SEQ_KEY))
    if (Number.isFinite(n) && n >= 1) return n
    // First run under the persisted scheme: seed the counter ABOVE every id that
    // already has persisted state (chatlog:/chatsession:/… keys), so a fresh pane
    // can never be handed an id whose old transcript/session is still around.
    let max = 0
    for (let i = 0; i < localStorage.length; i++) {
      const m = /(?:term|chat)-(\d+)/.exec(localStorage.key(i) || '')
      if (m) max = Math.max(max, Number(m[1]))
    }
    return max + 1
  } catch {
    return 1
  }
})()
function persistSeq(): void {
  try {
    localStorage.setItem(SEQ_KEY, String(seq))
  } catch {
    /* ignore */
  }
}
export function nextPaneId(): number {
  const n = seq++
  persistSeq()
  return n
}

// A chat pane's key. Random, so it cannot collide with an id whose state is still
// on disk — no counter to share, reset or fall behind. Existing panes keep their
// chat-N keys: both forms are opaque strings everywhere that matters (`startsWith
// ('chat-')`), so old and new panes coexist and nothing has to be migrated.
export function newChatKey(): string {
  return `chat-${crypto.randomUUID()}`
}

// First-message text for a freshly created chat pane, delivered ONE-SHOT so it is
// never serialized into the dock layout (which caused the priming message to be
// re-sent on every restart). CliChatPanel consumes+clears it on mount.
const pendingInitial = new Map<string, string>()
export function hasInitialText(chatKey: string): boolean {
  return pendingInitial.has(chatKey)
}
export function takeInitialText(chatKey: string): string | undefined {
  const v = pendingInitial.get(chatKey)
  if (v !== undefined) pendingInitial.delete(chatKey)
  return v
}
// Guard against a restored/imported layout whose ids are >= the current counter
// (e.g. paneSeq was cleared but layouts survived, or a layout came from elsewhere).
export function bumpPaneSeq(ids: string[]): void {
  let changed = false
  for (const id of ids) {
    const m = /(?:term|chat)-(\d+)/.exec(id)
    if (m && Number(m[1]) + 1 > seq) {
      seq = Number(m[1]) + 1
      changed = true
    }
  }
  if (changed) persistSeq()
}

// Open a native agent-chat panel. Its id doubles as the chat session key.
// `initialText` (e.g. code sent to the LLM) is delivered as the first message.
export type SplitDir = 'right' | 'below' | 'left' | 'above' | 'within'
// Placement relative to a reference panel (an explicit id, else the active panel);
// defaults to a right-split like native.
/**
 * Below this a panel is not small, it is broken: Korean wraps to one character
 * per line and the composer collapses to a stub. Shared with Workbench, which
 * enforces it as a floor on the groups themselves.
 */
export const MIN_PANEL_WIDTH = 260

/** Could the dock take one more COLUMN without crushing the ones it has? */
export function roomForAnotherColumn(api: DockviewApi): boolean {
  const width = api.width || 0
  if (!width) return true // pre-layout: don't second-guess it
  return api.groups.length === 0 || (api.groups.length + 1) * MIN_PANEL_WIDTH <= width
}

function placement(
  api: DockviewApi,
  dir?: SplitDir,
  refId?: string
): { referencePanel: string; direction: SplitDir } | undefined {
  const ref = (refId && api.getPanel(refId)) || api.activePanel
  if (!ref) return undefined
  // Out of room: open as a TAB in the reference's group instead of splitting.
  // Splitting regardless is how a dock ends up with twenty 40px slivers, most
  // of them pushed off the edge entirely once a minimum width is enforced.
  if (!roomForAnotherColumn(api)) return { referencePanel: ref.id, direction: 'within' }
  return { referencePanel: ref.id, direction: dir ?? 'right' }
}

/**
 * Fold the excess columns into tabs until what is left fits.
 *
 * A dock accumulates columns one "open beside this" at a time, and nothing ever
 * takes them back — twenty panes on a laptop means twenty 50px slivers, each too
 * narrow to read a sentence in. New panels now become tabs once the dock is
 * full, but a layout that got into that state before is not something riven
 * rewrites behind the user's back: this is the command that does it, on request.
 *
 * Panels keep their order and their contents; only their grouping changes, so
 * the way back is to drag one out again.
 */
export function tidyLayout(): number {
  const api = activeApi
  if (!api) return 0
  // How many columns this dock can show at a readable width.
  const capacity = Math.max(1, Math.floor((api.width || 0) / MIN_PANEL_WIDTH))
  const groups = [...api.groups]
  if (groups.length <= capacity) return 0
  // Keep the leftmost columns — they are the ones on screen, and the ones the
  // user arranged deliberately — and fold everything past them into the last
  // one that survives. Resolved up front, in ONE pass: folding group-by-group
  // re-enters this decision after every move and ends up shuffling the same
  // panel repeatedly (179 moves for 24 panels, measured).
  const keep = groups[capacity - 1]
  let moved = 0
  for (const group of groups.slice(capacity)) {
    for (const panel of [...group.panels]) {
      // 'center' = into that group as a tab, which is the whole point.
      panel.api.moveTo({ group: keep, position: 'center', skipSetActive: true })
      moved++
    }
  }
  return moved
}

// The chat pane whose turn is currently running — the "delegator". A spawned
// teammate (group_add_agent / pipeline) opens BESIDE this pane, not wherever the
// dock focus happens to be.
let delegator: string | null = null
export function setDelegator(chatKey: string | null): void {
  delegator = chatKey
}
export function getDelegator(): string | null {
  return delegator && activeApi?.getPanel(delegator) ? delegator : null
}

/**
 * Bring back a chat pane that was closed but whose conversation was kept — a
 * team member's (see Workbench's onDidRemovePanel). Same chatKey, so the pane
 * finds its saved state on mount: the transcript comes back on screen and the
 * CLI resumes the same session, not a new one. Returns '' when there is nothing
 * saved under that key, so the caller can fall back to a fresh pane.
 */
export function reopenChat(
  chatKey: string,
  dir?: SplitDir,
  refId?: string,
  title?: string,
  inactive?: boolean,
  agent?: string,
  inWorkspace?: string | null
): string {
  const target = dockAndWidFor(inWorkspace)
  if (!target) return ''
  const { api, wid } = target
  const saved = useSession.getState().sessions[wid]?.panes?.[chatKey]
  if (!saved?.session) return ''
  if (api.getPanel(chatKey)) {
    api.getPanel(chatKey)?.api.setActive()
    return chatKey
  }
  // Never `fresh`: that flag means "start an empty conversation", the opposite
  // of what reopening is for.
  setPaneState(wid, chatKey, { fresh: undefined })
  flushSessionSaveSync()
  const prevActive = inactive ? api.activePanel?.id : undefined
  api.addPanel({
    id: chatKey,
    component: 'chat',
    title: title || saved.title || (saved.cli === 'codex' ? 'Codex' : 'Claude Code'),
    params: { chatKey, pinnedTitle: title || undefined, agent: agent || saved.agent || undefined },
    renderer: 'always',
    position: placement(api, dir, refId)
  })
  if (prevActive && prevActive !== chatKey) api.getPanel(prevActive)?.api.setActive()
  return chatKey
}

export function addChat(
  initialText?: string,
  dir?: SplitDir,
  model?: string,
  refId?: string,
  title?: string,
  // When true the pane opens WITHOUT stealing focus. Agent-driven spawns (team
  // creation, pipeline stages, delegation) pass this so the user's current pane
  // keeps focus — only a user directly creating a single pane should move focus.
  inactive?: boolean,
  // A custom agent (.claude/agents/<name>.md) to run this pane as `claude --agent`.
  agent?: string,
  // Role/persona sent as a SYSTEM prompt at spawn (never as a chat turn).
  persona?: string,
  // The workspace to open in. Omitted = the one on screen; an agent-driven call
  // passes ITS OWN workspace so the pane never lands in the visible one.
  inWorkspace?: string | null,
  // Which agent backs the pane. Omitted = Claude Code.
  cli?: 'claude' | 'codex',
  // The root folder the chat runs in. Omitted = the workspace's own folder.
  root?: string
): string {
  const target = dockAndWidFor(inWorkspace)
  if (!target) return ''
  const { api, wid } = target
  const id = newChatKey()
  // A freshly minted pane MUST start empty. chatKeys are globally unique now, but
  // clear defensively, then seed the pane's model/title/agent into the workspace
  // tree (single source of truth) so ChatPanel reads them on mount.
  clearPaneState(wid, id)
  setPaneState(wid, id, {
    model: model && model !== 'default' ? model : undefined,
    title: title || undefined,
    agent: agent || undefined,
    persona: persona || undefined,
    cli: cli === 'codex' ? 'codex' : undefined,
    // Newly created here, so it starts an empty conversation instead of adopting
    // the workspace's most recent session. Only panes born through addChat get
    // this; a pane restored from a saved layout keeps the old fallback.
    fresh: true
  })
  flushSessionSaveSync() // durable immediately (survives quit/reload races)
  // "inactive" = don't end up focused. We do NOT use dockview's `inactive` add
  // option for this: a panel added inactive is lazily rendered (its content stays
  // blank until first activated). Instead add it ACTIVE (so it renders eagerly),
  // then restore focus to whatever pane was active before. Net: content is live
  // AND the user's pane keeps focus. (ChatPanel's focus timers re-check isActive,
  // so the brief activation doesn't yank the caret into the new pane.)
  const prevActive = inactive ? api.activePanel?.id : undefined
  // initialText is delivered one-shot (not via params) so it never gets serialized
  // into the layout and re-sent on restart.
  if (initialText) pendingInitial.set(id, initialText)
  api.addPanel({
    id,
    component: 'chat',
    // Named after the agent that runs in it, as a Codex pane is: "채팅" said what
    // kind of panel it was, not who was in it. Updated to the conversation's short title later.
    title: title || (cli === 'codex' ? 'Codex' : 'Claude Code'),
    params: { chatKey: id, pinnedTitle: title || undefined, agent: agent || undefined, root },
    renderer: 'always',
    position: placement(api, dir, refId)
  })
  if (prevActive && prevActive !== id) api.getPanel(prevActive)?.api.setActive()
  return id
}

/** A new chat pane: the CLI chat (the palette command). */
export function addCliChat(inWorkspace?: string | null): string {
  return addChat(undefined, undefined, undefined, undefined, undefined, false, undefined, undefined, inWorkspace, 'claude')
}

// Rename a live pane's tab and re-pin the title so it survives a reload and
// never gets clobbered by an auto-generated title. This is the ONE rename path:
// the agent-group editor, the MCP tools and a double-click on the tab itself all
// come through here, so the tab, the persisted tree and the agent roster can
// never disagree about a pane's name.
export function setChatTitle(chatKey: string, title: string): void {
  const wid = widForPane(chatKey)
  if (wid) setPaneState(wid, chatKey, { title })
  // The pane's OWN dock, not the visible one — renaming a pane in a background
  // workspace used to silently do nothing to its tab.
  ;(getApiFor(wid) ?? activeApi)?.getPanel(chatKey)?.api.setTitle(title)
  renameAgent(chatKey, title)
  // Keep the group roster in step. Members are addressed by NAME — by the org
  // chart, by the lead's instructions and by riven_ask_agent — so a renamed tab
  // used to leave all three pointing at a name nothing answered to.
  if (wid) {
    const groups = useAgentGroups.getState()
    for (const g of groups.byWorkspace[wid] ?? []) {
      if (g.members.some((m) => m.chatKey === chatKey)) {
        groups.updateMember(wid, g.group, chatKey, { name: title })
        break
      }
    }
  }
}

// Set/clear a chat pane's avatar override ("glyph.color"). The tab reads this on
// a 'riven:chatavatar' event so its icon updates live.
export function setChatAvatar(chatKey: string, spec: string | null): void {
  const wid = widForPane(chatKey)
  if (wid) setPaneState(wid, chatKey, { avatar: spec })
  window.dispatchEvent(new CustomEvent('riven:chatavatar', { detail: chatKey }))
}

// Open a new chat pane running a custom agent (.claude/agents/<name>.md). Titled
// by the agent name so the tab shows which agent it is; opens active since this is
// a direct user action.
export function openAgentChat(agent: string): string {
  return addChat(undefined, undefined, undefined, undefined, agent, false, agent)
}

/** launchAgent, in one root folder of a workspace. */
export function launchAgentInRoot(command: string, root: string, wid: string): void {
  const cli = nativeChatCli(command)
  if (cli) addChat(undefined, undefined, undefined, undefined, undefined, false, undefined, undefined, wid, cli, root)
  else addTerminal(command, undefined, undefined, wid, root)
}

/** openAgentChat, in one root folder of a workspace. */
export function openAgentChatInRoot(agent: string, root: string, wid: string): void {
  addChat(undefined, undefined, undefined, undefined, agent, false, agent, undefined, wid, undefined, root)
}

// A single entry for launching an AI agent so every path (agent picker, quick
// panel profiles) behaves the SAME: native chat when enabled + the CLI has a
// native driver (Claude), otherwise a terminal running the command. This removes
// the "sometimes CLI, sometimes chat" inconsistency.
export function isNativeChatAgent(command: string): boolean {
  return nativeChatCli(command) !== null
}
// The agent a bare launcher command maps to in a chat pane, or null when the
// command has to run in a terminal (arguments, another CLI).
export function nativeChatCli(command: string): 'claude' | 'codex' | null {
  const c = command.trim()
  if (/^claude(\s|$)/.test(c)) return 'claude'
  if (c === 'codex') return 'codex'
  return null
}
export function launchAgent(command: string, initialText?: string): void {
  const cli = nativeChatCli(command)
  if (cli)
    addChat(initialText, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, cli)
  else addTerminal(command)
}

export function addTerminal(
  initialCommand?: string,
  dir?: SplitDir,
  refId?: string,
  // See addChat's `inWorkspace`: agent-driven opens name their own workspace.
  inWorkspace?: string | null,
  // The root folder the shell starts in. Omitted = the workspace's own folder.
  root?: string
): void {
  const api = dockFor(inWorkspace)
  if (!api) return
  const paneId = nextPaneId()
  // The user opened it, so they mean to type in it. An agent opening one
  // (inWorkspace given) must not pull the caret out from under the user.
  if (inWorkspace === undefined) requestPaneFocusOnOpen(paneId)
  api.addPanel({
    id: `term-${paneId}`,
    component: 'terminal',
    title: initialCommand ? `❯ ${initialCommand}` : `❯ ${t('title.terminal')}`,
    params: { paneId, initialCommand, root },
    renderer: 'always',
    position: dir ? placement(api, dir, refId) : undefined
  })
}

const ROOT_TITLE: Record<'explorer' | 'git' | 'search', string> = {
  explorer: 'title.explorer',
  git: 'title.git',
  search: 'title.search'
}

/**
 * A panel that works in one root folder of a workspace: a terminal, an agent chat,
 * the explorer or git. Each call makes a new panel, so a workspace can have one per root.
 */
export function addRootPanel(
  kind: 'terminal' | 'chat' | 'explorer' | 'git' | 'search',
  root: string,
  wid: string,
  // A launcher (or any panel) the new one takes the place of, in its group.
  refId?: string
): void {
  if (kind === 'terminal') return addTerminal(undefined, refId ? 'within' : undefined, refId, wid, root)
  if (kind === 'chat') {
    addChat(undefined, refId ? 'within' : undefined, undefined, refId, undefined, false, undefined, undefined, wid, 'claude', root)
    return
  }
  const api = dockFor(wid)
  if (!api) return
  const name = root.replace(/\/+$/, '').split('/').pop() || root
  const ref = refId ?? api.activePanel?.id
  api.addPanel({
    id: `${kind}-${nextPaneId()}`,
    component: kind,
    title: `${t(ROOT_TITLE[kind])} · ${name}`,
    renderer: 'always',
    params: { root },
    position: ref ? { referencePanel: ref, direction: 'within' } : { direction: 'right' }
  })
}

// Open ANY panel kind, optionally as a split beside the active panel. This is the
// single entry point the split picker (⌘D / ⌘⇧D) uses, so every panel — not just
// terminals — can be split. Singleton panels focus if already open.
export type NamedPanel =
  | 'terminal'
  | 'chat'
  | 'editor'
  | 'search'
  | 'git'
  | 'preview'
  | 'notes'
  | 'api'
  | 'db'
  | 'agentgroup'
  | 'scheduler'
  | 'explorer'
export function openNamedPanel(id: NamedPanel, dir?: SplitDir, refId?: string): void {
  const api = activeApi
  if (!api) return
  if (id === 'terminal') return addTerminal(undefined, dir, refId)
  if (id === 'chat') {
    addChat(undefined, dir, undefined, refId)
    return
  }
  const existing = api.getPanel(id)
  if (existing) {
    existing.api.setActive()
    return
  }
  const cfg = SINGLETONS[id]
  api.addPanel({
    id,
    component: id,
    title: t(cfg.titleKey),
    renderer: 'always',
    position: dir ? placement(api, dir, refId) : { direction: cfg.direction }
  })
}

// One PR file, opened as its own diff editor tab. The id is derived from the PR
// and the path, so asking for the same file twice focuses the tab already open
// instead of stacking duplicates of the same diff.
export function openPrDiff(repo: string, number: number, path: string): void {
  const api = activeApi
  if (!api) return
  const id = `prdiff-${number}-${path}`
  const existing = api.getPanel(id)
  if (existing) {
    existing.api.setActive()
    return
  }
  api.addPanel({
    id,
    component: 'prdiff',
    // The filename alone: a tab strip full of full paths is unreadable, and the
    // panel header carries the path in full.
    title: path.split('/').pop() || path,
    renderer: 'always',
    params: { repo, number, path }
  })
}

// A "launcher" pane: an empty panel showing a picker of what to open. Used as the
// first panel of a new workspace and for ⌘D / ⌘⇧D splits — the panel appears
// first, then the user chooses its contents (instead of defaulting to a terminal).
export function openLauncher(dir?: SplitDir): string {
  const api = activeApi
  if (!api) return ''
  const id = `launcher-${nextPaneId()}`
  api.addPanel({
    id,
    component: 'launcher',
    title: t('title.launcher'),
    renderer: 'always',
    position: dir ? placement(api, dir) : undefined
  })
  return id
}

/**
 * An empty launcher in one workspace, for a folder the person picked (a root row in
 * the sidebar). The launcher opens already set to that root, so its panels go there.
 */
export function openLauncherIn(wid: string, root: string): void {
  const api = dockFor(wid)
  if (!api) return
  const ref = api.activePanel?.id
  api.addPanel({
    id: `launcher-${nextPaneId()}`,
    component: 'launcher',
    title: t('title.launcher'),
    renderer: 'always',
    params: { root },
    position: ref ? { referencePanel: ref, direction: 'within' } : undefined
  })
}

// The launcher's choice: open the picked kind IN the launcher's group, then remove
// the launcher so the new panel takes its place.
export function pickInLauncher(launcherId: string, kind: NamedPanel, root?: string): void {
  const api = activeApi
  if (!api) return
  const wid = widForApi(api)
  if (root && wid && (kind === 'terminal' || kind === 'git' || kind === 'explorer')) {
    addRootPanel(kind, root, wid, launcherId)
  } else {
    openNamedPanel(kind, 'within', launcherId)
  }
  const l = api.getPanel(launcherId)
  if (l) api.removePanel(l)
}

// Open a custom agent (.claude/agents) chat inside a launcher, replacing it.
export function pickAgentInLauncher(launcherId: string, agent: string, root?: string): void {
  const api = activeApi
  if (!api) return
  addChat(undefined, 'within', undefined, launcherId, agent, false, agent, undefined, undefined, undefined, root)
  const l = api.getPanel(launcherId)
  if (l) api.removePanel(l)
}

// Launch a detected AI CLI (Claude Code, Codex, …) inside a launcher: native chat
// when it has a driver (Claude) + the setting is on, else a terminal running it.
export function pickCliInLauncher(launcherId: string, cmd: string, root?: string): void {
  const api = activeApi
  if (!api) return
  const cli = nativeChatCli(cmd)
  if (cli) {
    addChat(undefined, 'within', undefined, launcherId, undefined, undefined, undefined, undefined, undefined, cli, root)
  } else {
    addTerminal(cmd, 'within', launcherId, undefined, root)
  }
  const l = api.getPanel(launcherId)
  if (l) api.removePanel(l)
}

// Split: add a terminal beside/below the active panel (cmux-style pane splits).
export function splitTerminal(direction: 'right' | 'below'): void {
  const api = activeApi
  if (!api) return
  const paneId = nextPaneId()
  const ref = api.activePanel
  requestPaneFocusOnOpen(paneId)
  api.addPanel({
    id: `term-${paneId}`,
    component: 'terminal',
    title: '❯ 터미널',
    params: { paneId },
    renderer: 'always',
    position: ref ? { referencePanel: ref.id, direction } : undefined
  })
}

function activateForKeyboard(panel: DockviewApi['activePanel']): void {
  if (!panel) return
  panel.api.setActive()
  arriveByKeyboard(panel)
  if (panel.id.startsWith('term-')) {
    const doc = panel.group.element.ownerDocument
    const previous = doc.activeElement
    const deadline = performance.now() + 3000
    const focus = (): void => {
      if (activeApi?.activePanel !== panel || performance.now() >= deadline) return
      if (doc.activeElement !== previous && doc.activeElement !== doc.body) return
      if (!focusPane(panel.id)) requestAnimationFrame(focus)
    }
    focus()
  } else if (panel.id === 'editor') {
    focusEditor()
  } else if (!focusPane(panel.id)) {
    panel.focus()
  }
}

// Cycle tabs within the active group (next/prev terminal tab).
export function cycleGroupTab(delta: number): void {
  const api = activeApi
  const group = api?.activeGroup
  if (!api || !group) return
  const panels = group.panels
  if (panels.length < 2) return
  const i = panels.findIndex((p) => p.id === group.activePanel?.id)
  const next = panels[(((i < 0 ? 0 : i) + delta) % panels.length + panels.length) % panels.length]
  activateForKeyboard(next)
}

// Focus the nth terminal (1-based) in the active workspace.
export function selectTerminal(n: number): void {
  const api = activeApi
  if (!api) return
  const terms = api.panels.filter((p) => p.id.startsWith('term-'))
  activateForKeyboard(terms[n - 1])
}

// Select the Nth tab in the ACTIVE dock group (any panel kind) — VS Code-style
// Ctrl+1..9 tab switching, works regardless of which panel is focused.
export function selectPanelInGroup(n: number): void {
  const api = activeApi
  if (!api) return
  const group = api.activeGroup ?? api.groups[0]
  activateForKeyboard(group?.panels[n - 1])
}

export type FocusDir = 'left' | 'right' | 'up' | 'down'

// The person moved to this pane with the keyboard. That is looking at it as much
// as a click is: a finished turn there is acknowledged, where it used to stay
// marked done until a key was typed into the pane. The caret also leaves the
// pane it came from when the new one takes no focus of its own (a Git or notes
// panel), so typing does not land in a chat that is no longer the active pane.
function arriveByKeyboard(panel: { id: string; view?: { content?: { element?: HTMLElement } } }): void {
  markPaneSeen(panel.id)
  if (getAgentStatus(panel.id) === 'done') setAgentStatus(panel.id, 'idle')
  const here = panel.view?.content?.element
  const active = document.activeElement as HTMLElement | null
  if (here && active && active !== document.body && !here.contains(active)) active.blur()
}

// Move focus to the split group spatially adjacent to the active one, in the
// given direction (Ctrl+Cmd+Arrow). Uses the groups' on-screen rects so it's
// truly directional (unlike cyclePanel's flat next/prev), matching how tiling
// window managers navigate splits.
export function focusGroupInDirection(dir: FocusDir): void {
  const api = activeApi
  if (!api) return
  const groups = api.groups
  if (groups.length < 2) return
  const active = api.activeGroup ?? groups[0]
  const from = active.element.getBoundingClientRect()
  const fx = from.left + from.width / 2
  const fy = from.top + from.height / 2
  const horizontal = dir === 'left' || dir === 'right'
  const sign = dir === 'left' || dir === 'up' ? -1 : 1

  let best: { g: (typeof groups)[number]; score: number } | null = null
  for (const g of groups) {
    if (g === active) continue
    const r = g.element.getBoundingClientRect()
    const cx = r.left + r.width / 2
    const cy = r.top + r.height / 2
    // Primary axis: how far in the requested direction; must be a real step.
    const primary = (horizontal ? cx - fx : cy - fy) * sign
    if (primary < 1) continue
    // Cross axis: penalize groups offset perpendicular to the direction so we
    // prefer the neighbor most directly in line with the current group.
    const cross = Math.abs(horizontal ? cy - fy : cx - fx)
    const score = primary + cross * 2
    if (!best || score < best.score) best = { g, score }
  }
  const target = best?.g
  const panel = target?.activePanel
  if (!panel) return
  activateForKeyboard(panel)
}

// Cycle the active dockview panel (keyboard navigation across the grid).
export function cyclePanel(delta: number): void {
  const api = activeApi
  if (!api) return
  const panels = api.panels
  if (panels.length < 2) return
  const i = panels.findIndex((p) => p.id === api.activePanel?.id)
  const next = panels[(((i < 0 ? 0 : i) + delta) % panels.length + panels.length) % panels.length]
  activateForKeyboard(next)
}

// Pop the active panel's group out into a separate OS window (useful when the
// screen is cramped or on a second monitor).
export function popoutActive(): void {
  const api = activeApi
  const panel = api?.activePanel
  if (!api || !panel) return
  try {
    api.addPopoutGroup(panel.group)
  } catch (e) {
    console.error('[dock] popout failed', e)
  }
}

// Ensure the editor panel exists (opened when a file is selected).
export function ensureEditor(): void {
  ensureEditorIn(activeApi)
}

// Make sure a SPECIFIC workspace's dock has an editor panel. Agent-driven opens
// go through this: the panel has to appear in the caller's workspace, not in the
// one on screen.
export function ensureEditorIn(api: DockviewApi | null): void {
  if (!api) return
  const existing = api.getPanel('editor')
  if (existing) {
    existing.api.setActive()
    return
  }
  const term = api.panels.find((p) => p.id.startsWith('term-'))
  api.addPanel({
    id: 'editor',
    component: 'editor',
    title: t('title.editor'),
    renderer: 'always',
    position: term ? { referencePanel: term.id, direction: 'right' } : undefined
  })
}

// Split the editor (VS Code-style): open `path` in a SECOND editor group that
// renders side-by-side INSIDE the editor panel. With no path, splits the primary
// group's current file. Also makes sure the editor panel is open.
export function openEditorSplit(path?: string): void {
  const api = activeApi
  const ws = useSession.getState().activeWorkspace
  if (!api || !ws) return
  const file = path ?? useSession.getState().sessions[ws]?.activePath
  if (!file) return
  splitPrimaryRight(ws, file)
  if (!api.getPanel('editor')) ensureEditor()
  else api.getPanel('editor')?.api.setActive()
}


const SINGLETONS: Record<string, { titleKey: string; direction: 'left' | 'right' | 'below' }> = {
  editor: { titleKey: 'title.editor', direction: 'right' },
  preview: { titleKey: 'title.preview', direction: 'right' },
  search: { titleKey: 'title.search', direction: 'left' },
  git: { titleKey: 'title.git', direction: 'left' },
  notes: { titleKey: 'title.notes', direction: 'right' },
  api: { titleKey: 'title.api', direction: 'right' },
  db: { titleKey: 'title.db', direction: 'right' },
  agentgroup: { titleKey: 'title.agentgroup', direction: 'right' },
  scheduler: { titleKey: 'title.scheduler', direction: 'right' },
  explorer: { titleKey: 'title.explorer', direction: 'left' }
}

// Bring a terminal's panel to the front of its group, so focusing it can land:
// a terminal cannot take the caret while its tab is behind another (⌘J after ⌘E did
// nothing for exactly this reason).
export function activateTerminalById(paneId: number): void {
  const api = activeApi
  if (!api) return
  api.getPanel(`term-${paneId}`)?.api.setActive()
}

// Close a terminal panel by its pane id (used by the focus-aware ⌘W handler).
export function closeTerminalById(paneId: number): void {
  const api = activeApi
  if (!api) return
  const panel = api.getPanel(`term-${paneId}`)
  if (panel) api.removePanel(panel)
}

export function togglePanel(
  id: keyof typeof SINGLETONS,
  // See addChat's `inWorkspace`: agent-driven opens name their own workspace.
  inWorkspace?: string | null
): void {
  const api = dockFor(inWorkspace)
  if (!api) return
  const existing = api.getPanel(id)
  if (existing) {
    existing.api.setActive()
  } else {
    const cfg = SINGLETONS[id]
    // Open as a TAB in the focused panel's group (⌘O adds beside what you're
    // looking at). Only when nothing is focused do we fall back to the panel's
    // default edge, which is also what a brand-new workspace gets.
    const ref = api.activePanel?.id
    api.addPanel({
      id,
      component: id,
      title: t(cfg.titleKey),
      renderer: 'always',
      position: ref
        ? { referencePanel: ref, direction: 'within' }
        : { direction: cfg.direction }
    })
  }
}
