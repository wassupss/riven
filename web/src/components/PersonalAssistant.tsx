import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Bell, ChevronLeft, Globe, GripHorizontal, History, Minus, NotebookPen, SlidersHorizontal, Sparkles, Terminal } from 'lucide-react'
import { due, startReminders, useReminders } from '../state/reminders'
import FloatSchedule from './FloatSchedule'
import CliChatPanel, { type CliChatParams } from '../dock/panels/CliChatPanel'
import { nextPaneId } from '../dock/registry'
import TerminalPane from './TerminalPane'
import PreviewPanel from '../dock/panels/PreviewPanel'
import NotesPanel from '../dock/panels/NotesPanel'
import { useT } from '../i18n'
import { assistantRole, globalContext } from '../lib/personalAssistant'
import type { Cli } from '../lib/models'
import { setAgentStatus } from '../state/agents'
import { dropCliChat } from '../state/cliChats'
import { useRoster } from '../state/roster'
import { loadPaneState, setPaneState, useSession } from '../state/session'
import { claudeConfigDirFor, getSettings, useSettings } from '../state/settings'
import { useUI } from '../state/ui'
import { StatusIcon } from './ui/status-icon'
import { Button, Segmented, TextArea } from './ui/Controls'
import { Card, CardHeader, CardContent, CardFooter } from './ui/card'
import Composer, { type ComposerHandle, type Outgoing } from '../dock/panels/clichat/Composer'

function disposeChat(key: string): void {
  window.api.cliChat.context(key, null)
  window.api.cliChat.stop(key)
  dropCliChat(key)
  setAgentStatus(key, 'idle')
  useRoster.getState().drop(key)
}

function close(): void {
  useUI.setState({ assistantOpen: false, floatCollapsed: true })
}

export default function PersonalAssistant(): JSX.Element | null {
  const t = useT()
  const open = useUI((s) => s.assistantOpen)
  const tab = useUI((s) => s.floatTab)
  const ready = useSession((s) => s.ready)
  const [dir, setDir] = useState<string>()
  const [failed, setFailed] = useState(false)
  const [mounted, setMounted] = useState(false)
  const [terminal, setTerminal] = useState<number>()
  const [notes, setNotes] = useState(false)
  const [browser, setBrowser] = useState(false)
  const [pos, setPos] = useState<{ x: number; y: number }>()
  const drag = useRef<{ x: number; y: number } | null>(null)
  const count = useReminders((s) => s.items.filter(due).length)
  const [notice, setNotice] = useState('')
  useEffect(() => {
    if (!ready) return
    void window.api.float.info().then((v) => {
      setDir(v.dir)
      useUI.setState({ floatShortcut: v.shortcut })
    }).catch(() => setFailed(true))
    const off = window.api.float.onEvent((action) => {
      if (action === 'toggle') useUI.getState().toggleAssistant()
      else useUI.setState({ assistantOpen: true, floatCollapsed: false })
    })
    const stop = startReminders((items) => {
      const text = items[0].title + (items.length > 1 ? ' +' + (items.length - 1) : '')
      setNotice(text)
      if (getSettings().notifications) window.api.notify.show('Riven Float', text, { paneId: 'float-reminder:' + items[0].id })
    })
    return () => { off(); stop() }
  }, [ready])
  useEffect(() => {
    if (!notice) return
    const id = window.setTimeout(() => setNotice(''), 10000)
    return () => window.clearTimeout(id)
  }, [notice])
  useLayoutEffect(() => {
    if (!open) return
    setMounted(true)
    if (tab === 'terminal' && terminal === undefined) setTerminal(nextPaneId())
    if (tab === 'notes') setNotes(true)
    if (tab === 'browser') setBrowser(true)
    if (tab === 'schedule') setNotice('')
  }, [open, tab, terminal])
  const select = (floatTab: typeof tab): void => useUI.setState({ floatTab, assistantOpen: true, floatCollapsed: false })
  return (
    <>
      {notice && count > 0 && <Button className="fixed right-4 top-12 z-[var(--z-popover)] h-auto max-w-[min(340px,90vw)] gap-2 p-3 shadow-[var(--elevation-float)]"
        aria-live="polite" onClick={() => select('schedule')}><Bell size={15} className="shrink-0 text-[var(--warning)]" /><span className="truncate">{notice}</span></Button>}
      {mounted && <Card role="dialog" aria-label={t('assistant.title')} hidden={!open} data-state={open ? 'open' : 'closed'}
        className="personal-assistant fixed right-3 bottom-9 z-50 m-0 h-[min(440px,calc(100vh-52px))] w-[min(480px,calc(100vw-24px))] flex-col bg-[var(--bg)] shadow-[var(--elevation-float)] [&:not([hidden])]:flex"
        style={pos && { left: `clamp(8px, ${pos.x}px, 100vw - 488px)`, top: `clamp(8px, ${pos.y}px, 100vh - 476px)` }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !e.defaultPrevented && !e.nativeEvent.isComposing && tab !== 'terminal') {
            e.stopPropagation()
            close()
          }
        }}>
        <CardHeader className="shrink-0 gap-1 border-b border-[var(--hairline)] px-2 py-2">
          <Segmented value={tab === 'schedule' || tab === 'chat' ? tab : ''} onChange={(v) => { if (v) select(v as typeof tab) }}
            options={[{ value: 'chat', label: t('title.chat') }, { value: 'schedule', label: <span className="inline-flex items-center gap-1">{t('float.schedule')}{count > 0 && <b className="text-[var(--warning)]">{count}</b>}</span> }]} />
          <div className="grid h-7 min-w-4 flex-1 cursor-grab touch-none place-items-center text-[var(--fg-dim)] active:cursor-grabbing"
            onPointerDown={(e) => {
              if (e.button !== 0) return
              const r = e.currentTarget.closest('[role=dialog]')!.getBoundingClientRect()
              drag.current = { x: e.clientX - r.left, y: e.clientY - r.top }
              e.currentTarget.setPointerCapture(e.pointerId)
            }}
            onPointerMove={(e) => {
              if (drag.current && e.buttons) setPos({ x: e.clientX - drag.current.x, y: e.clientY - drag.current.y })
            }}
            onLostPointerCapture={() => { drag.current = null }}>
            <GripHorizontal size={16} />
          </div>
          {([['terminal', Terminal, 'title.terminal'], ['browser', Globe, 'qp.browser'], ['notes', NotebookPen, 'title.notes']] as const).map(([id, Icon, label]) =>
            <Button key={id} size="sm" variant={tab === id ? 'default' : 'ghost'} className="w-7 px-0" aria-pressed={tab === id}
              aria-label={t(label)} title={t(label)} onClick={() => select(id)}><Icon size={14} /></Button>)}
          <Button variant="ghost" size="sm" className="w-7 px-0" title={t('float.collapse')} aria-label={t('float.collapse')} onClick={close}><Minus size={16} /></Button>
        </CardHeader>
        <div className="relative min-h-0 flex-1">
          <div hidden={tab !== 'schedule'} className="h-full"><FloatSchedule /></div>
          {failed && tab !== 'schedule' && <div role="alert" className="p-4">{t('float.error')}</div>}
          {dir && <>
            <GlobalChat workspace={dir} visible={open && tab === 'chat'} />
            {terminal !== undefined && <div hidden={!open || tab !== 'terminal'} className="h-full">
              <TerminalPane sessionKey={'term-' + terminal} cwd={dir} configDir={claudeConfigDirFor(null)} />
            </div>}
            {browser && <div className="h-full" hidden={!open || tab !== 'browser'}><PreviewPanel workspace={dir} /></div>}
            {notes && <div className="h-full" hidden={!open || tab !== 'notes'}><NotesPanel workspace={dir} /></div>}
          </>}
        </div>
      </Card>}
    </>
  )
}

function GlobalChat({ workspace, visible }: { workspace: string; visible: boolean }): JSX.Element {
  const t = useT()
  const [cli, setCli] = useState<Cli>(() => getSettings().assistantCli)
  const [chat, setChat] = useState<CliChatParams | null>(null)
  const sender = useRef<((text: string, images: string[]) => void) | null>(null)
  const [home, setHome] = useState(true)
  const [editing, setEditing] = useState(false)
  const preferences = useSettings((s) => s.settings.assistantInstructions)
  const [draft, setDraft] = useState(preferences)
  const input = useRef<ComposerHandle>(null)
  const box = useRef<HTMLDivElement>(null)
  const chatKey = `chat-assistant-global-${cli}`
  const previous = home && loadPaneState(workspace, chatKey).session
  const live = useRoster((s) => chat ? s.live[chat.chatKey] : undefined)
  const working = !!(live?.busy || live?.attention === 'needs_input')
  const same = chat?.chatKey === chatKey

  useEffect(() => {
    if (!visible || editing) return
    const win = box.current?.ownerDocument.defaultView ?? window
    const frame = win.requestAnimationFrame(() => {
      if (home) input.current?.focus()
      else box.current?.querySelector<HTMLTextAreaElement>('.cli-chat-term textarea,.cli-chat-body:not([hidden]) .cli-response [data-response],.cli-chat-body:not([hidden]):not(.responding) .chat-input')?.focus()
    })
    return () => win.cancelAnimationFrame(frame)
  }, [visible, home, editing])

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
        context: () => globalContext(getSettings().assistantInstructions)
      }
    })
    setHome(false)
  }

  return (
    <div ref={box} hidden={!visible} className="assistant-space h-full min-h-0 flex-col [&:not([hidden])]:flex">
      <CardHeader className="shrink-0 gap-1 px-2 pt-1">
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
          cwd={workspace}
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
