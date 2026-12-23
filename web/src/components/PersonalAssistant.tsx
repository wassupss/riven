import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { HostScope } from '../lib/hostWindow'
import { floatDocument, openFloatWindow } from '../lib/floatWindow'
import { chordFromEvent, keymap } from '../keybindings/keys'
import { ChevronDown, ChevronLeft, Folder, History, Minimize2, Minus, Pin, PinOff, SlidersHorizontal, Sparkles } from 'lucide-react'
import CliChatPanel, { type CliChatParams } from '../dock/panels/CliChatPanel'
import { getApiFor, nextPaneId } from '../dock/registry'
import TerminalPane from './TerminalPane'
import PreviewPanel from '../dock/panels/PreviewPanel'
import NotesPanel from '../dock/panels/NotesPanel'
import { useT } from '../i18n'
import { assistantContext, assistantKey, assistantRole, floatStatus } from '../lib/personalAssistant'
import type { Cli } from '../lib/models'
import { setAgentStatus } from '../state/agents'
import { dropCliChat } from '../state/cliChats'
import { useRoster } from '../state/roster'
import { onWorkspaceClosed, pathOf, setPaneState, useSession, workspaceName } from '../state/session'
import { claudeConfigDirFor, getSettings, useSettings } from '../state/settings'
import { useUI } from '../state/ui'
import { StatusIcon } from './ui/status-icon'
import { Button, Segmented, TextArea } from './ui/Controls'
import { Card, CardHeader, CardContent, CardFooter } from './ui/card'
import Composer, { type ComposerHandle, type Outgoing } from '../dock/panels/clichat/Composer'

function close(): void {
  if (floatDocument() && navigator.platform.includes('Mac')) {
    useUI.setState({ floatCollapsed: true })
  } else {
    useUI.setState({ assistantOpen: false })
  }
}

function disposeChat(key: string): void {
  window.api.cliChat.context(key, null)
  window.api.cliChat.stop(key)
  dropCliChat(key)
  setAgentStatus(key, 'idle')
  useRoster.getState().drop(key)
}

type Tab = 'chat' | 'terminal' | 'browser' | 'notes'

export default function PersonalAssistant(): JSX.Element | null {
  const open = useUI((s) => s.assistantOpen)
  const collapsed = useUI((s) => s.floatCollapsed)
  const [host, setHost] = useState<Window | null>(null)
  const [inline, setInline] = useState(false)
  const nativeHidden = useRef(false)
  useEffect(() => window.api.float.onEvent((event) => {
    if (event === 'close') return close()
    if (event === 'hidden') {
      nativeHidden.current = true
      useUI.setState({ assistantOpen: false })
    } else {
      if (useUI.getState().assistantOpen) void window.api.float.window('show')
      useUI.setState({ assistantOpen: true, floatCollapsed: false })
    }
  }), [])
  useEffect(() => {
    if (!open) {
      if (!nativeHidden.current && floatDocument()) void window.api.float.window('hide')
      return
    }
    nativeHidden.current = false
    if (inline) return
    let live = true
    void openFloatWindow().then((win) => {
      if (!live) return
      if (!win) return setInline(true)
      setHost(win)
      void window.api.float.window('show')
    })
    return () => { live = false }
  }, [open, inline])
  useLayoutEffect(() => {
    if (!host || host.closed || !collapsed) return
    const root = host.document.documentElement
    root.classList.add('float-collapsed')
    void window.api.float.window('collapse').then((ok) => {
      if (!ok) useUI.setState({ floatCollapsed: false })
    })
    return () => {
      root.classList.remove('float-collapsed')
      void window.api.float.window('expand')
    }
  }, [host, collapsed])
  if (!host && !inline) return null
  const content = <HostScope>
    <FloatWorkspace open={open && !collapsed} />
    {collapsed && <FloatBubble />}
  </HostScope>
  if (host && !host.closed) return createPortal(content, host.document.body)
  return <Card hidden={!open} className="fixed right-3 bottom-9 z-[var(--z-popover)] h-[min(398px,85vh)] w-[min(490px,94vw)] shadow-[var(--elevation-float)]">{content}</Card>
}

function FloatBubble(): JSX.Element {
  const t = useT()
  const status = useRoster(({ live }) => floatStatus(live))
  const start = useRef<{ x: number; y: number } | null>(null)
  const moved = useRef(false)
  return (
    <div className="grid h-full place-items-center">
      <Button className="relative size-12 rounded-full border-[var(--edge-strong)] p-0 shadow-md"
        aria-label={t('float.expand')} title={t('float.expand')}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          start.current = { x: e.screenX, y: e.screenY }
          moved.current = false
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          const from = start.current
          if (!from || !e.buttons) return
          if (!moved.current && Math.hypot(e.screenX - from.x, e.screenY - from.y) < 5) return
          moved.current = true
          void window.api.float.window('move')
        }}
        onLostPointerCapture={() => { start.current = null }}
        onClick={(e) => {
          if (!moved.current || !e.detail) useUI.setState({ floatCollapsed: false })
        }}>
        <Sparkles size={21} strokeWidth={1.7} />
        {status !== 'idle' && <span className="absolute -right-1 -top-1 grid size-5 place-items-center rounded-full bg-[var(--bg)] shadow-sm" aria-live="polite">
          <StatusIcon kind={status} size={15} />
        </span>}
      </Button>
    </div>
  )
}

function FloatWorkspace({ open }: { open: boolean }): JSX.Element {
  const t = useT()
  const active = useSession((s) => s.activeWorkspace)
  const workspaces = useSession((s) => s.openWorkspaces)
  const names = useSession((s) => s.names)
  // Changing the main dock must not redirect a shell, draft or conversation.
  const [target, setTarget] = useState(active)
  const ws = target && workspaces.includes(target) ? target : active
  const [visited, setVisited] = useState<string[]>(() => active ? [active] : [])
  const [tab, setTab] = useState<Tab>('chat')
  const [pick, setPick] = useState(false)
  const [pinned, setPinned] = useState(true)
  const [browser, setBrowser] = useState(false)
  const [terminals, setTerminals] = useState<Record<string, number>>({})
  const [notes, setNotes] = useState<string[]>([])
  const [browserId] = useState(() => 'float-' + crypto.randomUUID())
  const container = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    if (!open) return
    if (tab === 'browser') setBrowser(true)
    if (!ws) return
    setTarget(ws)
    setVisited((prev) => prev.includes(ws) ? prev : [...prev, ws])
    if (tab === 'terminal' && !terminals[ws]) {
      const id = nextPaneId()
      setTerminals((prev) => ({ ...prev, [ws]: id }))
    }
    if (tab === 'notes') setNotes((prev) => prev.includes(ws) ? prev : [...prev, ws])
  }, [ws, open, tab, terminals])

  useEffect(() => onWorkspaceClosed((wid) => {
    if (terminals[wid]) window.api.pty.kill('term-' + terminals[wid])
    setTerminals(({ [wid]: _, ...rest }) => rest)
    setVisited((prev) => prev.filter((w) => w !== wid))
    setNotes((prev) => prev.filter((w) => w !== wid))
    setTarget((prev) => prev === wid ? null : prev)
  }), [terminals])

  useEffect(() => {
    const win = container.current?.ownerDocument.defaultView
    if (!win || win === window) return
    const key = (e: KeyboardEvent): void => {
      if (e.isComposing || e.defaultPrevented) return
      if (chordFromEvent(e) === keymap.binding('assistant.toggle')) {
        e.preventDefault()
        useUI.getState().toggleAssistant()
      }
    }
    win.addEventListener('keydown', key, true)
    return () => win.removeEventListener('keydown', key, true)
  }, [])

  return (
    <div className="personal-assistant flex h-full min-h-0 flex-col bg-[var(--bg)]" ref={container}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing) return
        if (pick) setPick(false)
        else if (tab === 'chat') close()
      }}>
      <CardHeader className="shrink-0 gap-1 border-b border-[var(--hairline)] px-2 py-2">
        <Segmented<Tab> value={tab} onChange={(value) => { setTab(value); setPick(false) }}
          options={[
            { value: 'chat', label: t('title.chat') },
            { value: 'terminal', label: t('title.terminal') },
            { value: 'browser', label: t('qp.browser') },
            { value: 'notes', label: t('title.notes') }
          ]} />
        <span className="flex-1" />
        {floatDocument() && <Button variant="ghost" size="sm" className="w-7 px-0" aria-pressed={pinned}
          title={t('float.pin')} aria-label={t('float.pin')}
          onClick={async () => {
            if (await window.api.float.window(pinned ? 'unpin' : 'pin')) setPinned(!pinned)
          }}>{pinned ? <Pin size={14} /> : <PinOff size={14} />}</Button>}
        {floatDocument() && navigator.platform.includes('Mac') &&
          <Button variant="ghost" size="sm" className="w-7 px-0" title={t('float.collapse')} aria-label={t('float.collapse')}
            onClick={() => { setPick(false); close() }}>
            <Minimize2 size={15} />
          </Button>}
        <Button variant="ghost" size="sm" className="w-7 px-0" title={t('float.hide')} aria-label={t('float.hide')} onClick={() => useUI.setState({ assistantOpen: false })}>
          <Minus size={16} />
        </Button>
      </CardHeader>
      {tab !== 'browser' && <div className="relative flex shrink-0 items-center px-2 py-1">
        <Button size="sm" variant="ghost" className="max-w-[calc(100%-88px)] text-[var(--fg-dim)]" aria-expanded={pick}
          title={ws ? pathOf(ws) : t('ws.openFolder')} onClick={() => setPick(!pick)}>
          <Folder size={13} className="shrink-0" />
          <span className="truncate">{ws ? workspaceName(ws, names) : t('ws.openFolder')}</span>
          <ChevronDown size={12} />
        </Button>
        {pick && <Card className="absolute inset-x-2 top-full z-[var(--z-popover)] m-0 max-h-[50vh] overflow-y-auto p-1 shadow-[var(--elevation-float)]">
          {workspaces.map((w) => <Button key={w} variant="ghost" className="w-full justify-start" title={pathOf(w)}
            onClick={() => { setTarget(w); setPick(false) }}>
            <span className="truncate">{workspaceName(w, names)}</span>
            <span className="min-w-0 truncate text-[length:var(--text-xs)] text-[var(--fg-dim)]">{pathOf(w)}</span>
          </Button>)}
          <Button variant="ghost" className="w-full justify-start" onClick={async () => {
            setPick(false)
            const path = await window.api.workspace.pickFolder()
            if (path) {
              useSession.getState().openWorkspace(path)
              setTarget(useSession.getState().activeWorkspace)
            }
          }}>{t('ws.openFolder')}</Button>
        </Card>}
      </div>}
      <div className="relative min-h-0 flex-1" onPointerDown={() => setPick(false)}>
        {!ws && tab !== 'browser' && <div className="grid h-full place-items-center">
          <Button onClick={() => setPick(true)}><Folder size={14} />{t('ws.openFolder')}</Button>
        </div>}
        {visited.map((w) => <WorkspaceAssistant key={w} workspace={w} visible={open && ws === w && tab === 'chat'} />)}
        {Object.entries(terminals).map(([w, id]) => <div key={id} hidden={!open || ws !== w || tab !== 'terminal'} className="h-full">
          <TerminalPane sessionKey={'term-' + id} cwd={pathOf(w)} configDir={claudeConfigDirFor(w)} />
        </div>)}
        {browser && <div className="h-full" hidden={!open || tab !== 'browser'}><PreviewPanel workspace={browserId} contextWorkspace={ws} /></div>}
        {notes.map((w) => <div key={w} hidden={!open || ws !== w || tab !== 'notes'} className="h-full"><NotesPanel workspace={w} /></div>)}
      </div>
    </div>
  )
}

function WorkspaceAssistant({ workspace, visible }: { workspace: string; visible: boolean }): JSX.Element {
  const t = useT()
  const [cli, setCli] = useState<Cli>(() => getSettings().assistantCli)
  const [chat, setChat] = useState<CliChatParams | null>(null)
  const sender = useRef<((text: string, images: string[]) => void) | null>(null)
  const [id] = useState(() => crypto.randomUUID())
  const [home, setHome] = useState(true)
  const [editing, setEditing] = useState(false)
  const preferences = useSettings((s) => s.settings.assistantInstructions)
  const [draft, setDraft] = useState(preferences)
  const input = useRef<ComposerHandle>(null)
  const box = useRef<HTMLDivElement>(null)
  const key = useSession((s) => assistantKey(s.sessions[workspace]?.panes, cli))
  const chatKey = key ?? `chat-assistant-${cli}-${id}`
  const previous = useSession((s) => key && s.sessions[workspace]?.panes?.[key]?.session)
  const live = useRoster((s) => chat ? s.live[chat.chatKey] : undefined)
  const working = !!(live?.busy || live?.attention === 'needs_input')
  const same = chat?.chatKey === key && !!chat

  useEffect(() => {
    if (!visible || editing) return
    const win = box.current?.ownerDocument.defaultView ?? window
    const frame = win.requestAnimationFrame(() => {
      if (home) input.current?.focus()
      else box.current?.querySelector<HTMLTextAreaElement>('.cli-chat-term textarea,.cli-chat-body:not([hidden]) .cli-response [data-response],.cli-chat-body:not([hidden]):not(.responding) .chat-input')?.focus()
    })
    return () => win.cancelAnimationFrame(frame)
  }, [visible, home, editing])

  useEffect(() => onWorkspaceClosed((wid) => {
    if (chat && wid === workspace) disposeChat(chat.chatKey)
  }), [workspace, chat])

  function start(first?: Pick<Outgoing, 'text' | 'images'>): void {
    if (same) {
      if (first) {
        if (!sender.current || working) return
        sender.current(first.text, first.images)
      }
      setHome(false)
      return
    }
    if (working) return
    if (chat) disposeChat(chat.chatKey)
    const title = t('assistant.title')
    setPaneState(workspace, chatKey, { title, persona: assistantRole, cli, fresh: true })
    useSettings.getState().set({ assistantCli: cli })
    setChat({
      chatKey, pinnedTitle: title,
      assistant: {
        first,
        send: sender,
        context: () => assistantContext(pathOf(workspace), useSession.getState().sessions[workspace]?.activePath ?? null,
          getApiFor(workspace)?.activePanel?.title, getSettings().assistantInstructions)
      }
    })
    setHome(false)
  }

  return (
    <div ref={box} hidden={!visible} className="assistant-space h-full min-h-0 flex-col [&:not([hidden])]:flex">
      <CardHeader className="absolute right-0 bottom-full gap-1 px-2 pb-1 pt-0">
        {!home && (
          <Button variant="ghost" size="sm" className="w-7 px-0" onClick={() => setHome(true)}
            disabled={working} aria-label={t('assistant.home')} title={t('assistant.home')}>
            <ChevronLeft size={16} />
          </Button>
        )}
        <span className="flex-1" />
        <StatusIcon kind={live?.attention === 'needs_input' ? 'attn' : live?.busy ? 'busy' : 'idle'} />
        <Button variant="ghost" size="sm" className="w-7 px-0" title={t('assistant.settings')}
          aria-label={t('assistant.settings')} aria-expanded={editing}
          onClick={() => { setDraft(preferences); setEditing(!editing) }}>
          <SlidersHorizontal size={14} />
        </Button>
      </CardHeader>
      {editing && (
        <>
          <CardContent className="pt-0">
            <label className="grid gap-2 text-[length:var(--text-sm)] text-[var(--fg)]">
              {t('assistant.settings')}
              <TextArea className="overflow-x-hidden max-h-[45vh]" value={draft} autoFocus maxLength={2000} rows={4} onChange={(e) => setDraft(e.target.value)}
                placeholder={t('assistant.prefHint')} />
            </label>
          </CardContent>
          <CardFooter className="justify-end">
            <Button size="sm" onClick={() => setEditing(false)}>{t('common.cancel')}</Button>
            <Button size="sm" variant="primary" onClick={() => {
              useSettings.getState().set({ assistantInstructions: draft.trim() })
              setEditing(false)
            }}>{t('assistant.save')}</Button>
          </CardFooter>
        </>
      )}
      <div hidden={!home || editing} className="assistant-start min-h-0 flex-1 flex-col [&:not([hidden])]:flex">
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 overflow-hidden text-[var(--fg-dim)]">
          <Sparkles size={20} strokeWidth={1.5} />
          <span className="text-[length:var(--text-sm)]">{t('assistant.title')}</span>
        </div>
        <Composer
          ref={input}
          chatKey={chatKey}
          workspace={workspace}
          cli={cli}
          cwd={pathOf(workspace)}
          configDir={claudeConfigDirFor(workspace)}
          busy={false}
          waiting={false}
          dead={false}
          parked={false}
          canSchedule={false}
          placeholder={t('assistant.placeholder')}
          getTitle={() => t('assistant.title')}
          controls={
            <>
              <Segmented<Cli> value={cli} onChange={setCli}
                options={[{ value: 'claude', label: 'Claude Code' }, { value: 'codex', label: 'Codex' }]} />
              {(same || previous) && (
                <Button size="sm" variant="ghost" className="w-7 px-0" onClick={() => start()}
                  title={t('assistant.resume')} aria-label={t('assistant.resume')}>
                  <History size={14} />
                </Button>
              )}
            </>
          }
          onSubmit={({ text, images }) => start({ text, images })}
          onStop={() => {}}
        />
      </div>
      {chat && <div hidden={home || editing} className="min-h-0 flex-1" data-assistant-key={chat.chatKey}>
        <CliChatPanel key={chat.chatKey} workspace={workspace} params={chat} />
      </div>}
    </div>
  )
}
