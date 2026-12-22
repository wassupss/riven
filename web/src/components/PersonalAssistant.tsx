import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, Folder, History, SlidersHorizontal, Sparkles, X } from 'lucide-react'
import CliChatPanel, { type CliChatParams } from '../dock/panels/CliChatPanel'
import { getApiFor } from '../dock/registry'
import { useT } from '../i18n'
import { assistantContext, assistantKey, assistantRole } from '../lib/personalAssistant'
import type { Cli } from '../lib/models'
import { setAgentStatus } from '../state/agents'
import { dropCliChat } from '../state/cliChats'
import { useRoster } from '../state/roster'
import { onWorkspaceClosed, pathOf, setPaneState, useSession, workspaceName } from '../state/session'
import { claudeConfigDirFor, getSettings, useSettings } from '../state/settings'
import { useUI } from '../state/ui'
import { StatusIcon } from './ui/status-icon'
import { Button, Segmented, TextArea } from './ui/Controls'
import { Card, CardHeader, CardTitle, CardContent, CardFooter } from './ui/card'
import Composer, { type ComposerHandle, type Outgoing } from '../dock/panels/clichat/Composer'

function close(): void {
  useUI.setState({ assistantOpen: false })
}

function disposeChat(key: string): void {
  window.api.cliChat.context(key, null)
  window.api.cliChat.stop(key)
  dropCliChat(key)
  setAgentStatus(key, 'idle')
  useRoster.getState().drop(key)
}

export default function PersonalAssistant(): JSX.Element | null {
  const open = useUI((s) => s.assistantOpen)
  const ws = useSession((s) => s.activeWorkspace)
  const [visited, setVisited] = useState<string[]>([])
  const t = useT()
  useEffect(() => {
    if (open && ws) setVisited((prev) => prev.includes(ws) ? prev : [...prev, ws])
  }, [open, ws])
  useEffect(() => onWorkspaceClosed((wid) => setVisited((prev) => prev.filter((w) => w !== wid))), [])
  useEffect(() => {
    if (!open) return
    const before = document.activeElement
    return () => {
      if (before instanceof HTMLElement && before.isConnected && document.activeElement === document.body) before.focus()
    }
  }, [open])
  if (!open && !visited.length) return null
  return (
    <Card role="dialog" className="personal-assistant has-[.slash-menu]:overflow-visible fixed right-3 bottom-[34px] z-[var(--z-popover)] m-0 w-[min(430px,calc(100vw-24px))] max-h-[calc(100vh-70px)] bg-[var(--bg)] shadow-[var(--elevation-float)]"
      hidden={!open} aria-label={t('assistant.title')}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented && !e.nativeEvent.isComposing) close()
      }}>
      {visited.map((wid) => <WorkspaceAssistant key={wid} workspace={wid} visible={open && ws === wid} />)}
      {!ws && (
        <CardHeader className="pb-2.5">
          <Sparkles size={15} />
          <CardTitle className="flex-1">{t('assistant.title')}</CardTitle>
          <Button size="sm" onClick={async () => {
            const dir = await window.api.workspace.pickFolder()
            if (dir) useSession.getState().openWorkspace(dir)
          }}>{t('ws.openFolder')}</Button>
          <Button variant="ghost" size="sm" className="w-7 px-0" onClick={close} aria-label={t('common.close')}><X size={15} /></Button>
        </CardHeader>
      )}
    </Card>
  )
}

function WorkspaceAssistant({ workspace, visible }: { workspace: string; visible: boolean }): JSX.Element {
  const t = useT()
  const name = useSession((s) => workspaceName(workspace, s.names))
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
    const frame = requestAnimationFrame(() => {
      if (home) input.current?.focus()
      else box.current?.querySelector<HTMLTextAreaElement>('.cli-chat-term textarea,.cli-chat-body:not([hidden]) .chat-input')?.focus()
    })
    return () => cancelAnimationFrame(frame)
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
    <div ref={box} hidden={!visible} className="assistant-space">
      <CardHeader className="gap-1 py-2">
        {!home && (
          <Button variant="ghost" size="sm" className="w-7 px-0" onClick={() => setHome(true)}
            disabled={working} aria-label={t('assistant.home')} title={t('assistant.home')}>
            <ChevronLeft size={16} />
          </Button>
        )}
        <Sparkles size={15} className="mr-1 shrink-0 text-[var(--fg-dim)]" />
        <CardTitle className="shrink-0">{t('assistant.title')}</CardTitle>
        <span className="ml-2 flex min-w-0 flex-1 items-center gap-1 text-[length:var(--text-xs)] text-[var(--fg-dim)]" title={pathOf(workspace)}>
          <Folder size={12} className="shrink-0" /><span className="truncate">{name}</span>
        </span>
        <StatusIcon kind={live?.attention === 'needs_input' ? 'attn' : live?.busy ? 'busy' : 'idle'} />
        <Button variant="ghost" size="sm" className="w-7 px-0" title={t('assistant.settings')}
          aria-label={t('assistant.settings')} aria-expanded={editing}
          onClick={() => { setDraft(preferences); setEditing(!editing) }}>
          <SlidersHorizontal size={14} />
        </Button>
        <Button variant="ghost" size="sm" className="w-7 px-0" onClick={close} aria-label={t('common.close')}>
          <X size={15} />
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
      <div hidden={!home || editing} className="assistant-start">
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
      {chat && <div hidden={home || editing} className="h-[min(570px,calc(100vh-120px))]" data-assistant-key={chat.chatKey}>
        <CliChatPanel key={chat.chatKey} workspace={workspace} params={chat} />
      </div>}
    </div>
  )
}
