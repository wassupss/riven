import { useEffect, useState } from 'react'
import { GitBranch, History, Pencil, Plus, Trash2 } from 'lucide-react'
import { useT, type TFn } from '../../../i18n'
import { getSettings } from '../../../state/settings'
import { Button } from '@/components/ui/button'
import { Card, CardHeader, CardTitle } from '@/components/ui/card'

// Past conversations of this workspace, from the CLI's own files (Claude
// Code's transcripts, or Codex's rollouts started in this folder): resume
// one, resume a copy (fork), rename, delete, or start a new one. The
// conversation running in the pane is renamed through the CLI itself
// (/rename), so the CLI's later copy of the title cannot undo it. Codex has
// no way to name a conversation that is not running (its /rename is the
// only one), so its past rows are not renamed here; a delete is Codex's own
// `codex delete`.

interface Row {
  id: string
  title: string
  mtime: number
  messages: number
}

function ago(ts: number, t: TFn): string {
  const s = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (s < 60) return t('chat.time.now')
  if (s < 3600) return t('chat.time.min', { n: Math.floor(s / 60) })
  if (s < 86400) return t('chat.time.hour', { n: Math.floor(s / 3600) })
  return t('chat.time.day', { n: Math.floor(s / 86400) })
}

export default function SessionPicker({
  chatKey,
  cli = 'claude',
  cwd,
  configDir,
  current,
  onOpen,
  onNew,
  onClose
}: {
  chatKey: string
  cli?: 'claude' | 'codex'
  cwd: string
  configDir?: string
  current: string | null
  onOpen: (id: string, fork: boolean) => void
  onNew: () => void
  onClose: () => void
}): JSX.Element {
  const t = useT()
  const [rows, setRows] = useState<Row[] | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const codex = cli === 'codex'
  const reload = (): void => {
    void (codex ? window.api.chat.codexSessions(cwd) : window.api.chat.sessions(cwd, configDir)).then(setRows)
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(reload, [cwd, configDir, cli])

  const commitRename = async (id: string): Promise<void> => {
    const name = draft.trim()
    setEditing(null)
    if (!name) return
    setRows((prev) => prev?.map((r) => (r.id === id ? { ...r, title: name } : r)) ?? prev)
    if (id === current) await window.api.cliChat.rename(chatKey, name)
    else await window.api.chat.sessionRename(cwd, id, name, configDir)
    // The CLI writes its title line a moment after the command runs.
    setTimeout(reload, id === current ? 1500 : 0)
  }
  const remove = async (r: Row): Promise<void> => {
    if (getSettings().confirmDeleteSession && !window.confirm(t('chat.sessionDeleteConfirm', { title: r.title }))) return
    setRows((prev) => prev?.filter((x) => x.id !== r.id) ?? prev)
    await (codex ? window.api.chat.codexSessionDelete(r.id) : window.api.chat.sessionDelete(cwd, r.id, configDir))
    reload()
  }

  return (
    <Card
      className="cli-chat-sessions"
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !editing) {
          e.preventDefault()
          onClose()
        }
      }}
    >
      <CardHeader className="gap-1.5 border-b border-[var(--edge)] py-[9px]">
        <History size={14} />
        <CardTitle>{t('chat.resumeTitle')}</CardTitle>
        <span className="cli-chat-spacer" />
        <Button size="sm" onClick={onNew}>
          <Plus size={12} /> {t('clichat.session.new')}
        </Button>
      </CardHeader>
      {rows === null ? (
        <div className="set-note !px-3 !pt-2 !pb-2.5">…</div>
      ) : rows.length === 0 ? (
        <div className="set-note !px-3 !pt-2 !pb-2.5">{t('chat.resumeEmpty')}</div>
      ) : (
        <div className="max-h-[260px] overflow-y-auto overscroll-contain p-1">
          {rows.map((r) => (
            <div key={r.id} className={`picker-row${r.id === current ? ' active' : ''}`}>
              {editing === r.id ? (
                <input
                  className="picker-rename"
                  autoFocus
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onBlur={() => void commitRename(r.id)}
                  onKeyDown={(e) => {
                    e.stopPropagation()
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) void commitRename(r.id)
                    if (e.key === 'Escape') setEditing(null)
                  }}
                />
              ) : (
                <button className="picker-item" onClick={() => r.id !== current && onOpen(r.id, false)}>
                  <span className="picker-title">
                    {r.title}
                    {r.id === current && <span className="cli-chat-current"> · {t('clichat.session.current')}</span>}
                  </span>
                  <span className="picker-meta">
                    {ago(Number(r.mtime), t)} · {r.messages}
                  </span>
                </button>
              )}
              {editing !== r.id && (
                <span className="picker-acts">
                  <button className="picker-act" title={t('chat.sessionFork')} onClick={() => onOpen(r.id, true)}>
                    <GitBranch size={12} />
                  </button>
                  {(!codex || r.id === current) && (
                    <button
                      className="picker-act"
                      title={t('chat.sessionRename')}
                      onClick={() => {
                        setDraft(r.title.replace(/…$/, ''))
                        setEditing(r.id)
                      }}
                    >
                      <Pencil size={12} />
                    </button>
                  )}
                  {r.id !== current && (
                    <button className="picker-act danger" title={t('chat.sessionDelete')} onClick={() => void remove(r)}>
                      <Trash2 size={12} />
                    </button>
                  )}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}
