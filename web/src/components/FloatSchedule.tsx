import { useState } from 'react'
import { Bell, CheckCircle2, Circle, Clock3, Plus, Trash2 } from 'lucide-react'
import { useT } from '../i18n'
import { addReminder, due, updateReminder, useReminders } from '../state/reminders'
import { Button, TextInput } from './ui/Controls'

export default function FloatSchedule(): JSX.Element {
  const t = useT()
  const { items, error } = useReminders()
  const [title, setTitle] = useState('')
  const [at, setAt] = useState('')
  const [failed, setFailed] = useState(false)
  const [remove, setRemove] = useState('')
  const [history, setHistory] = useState(false)
  const done = items.filter((r) => r.done).length
  const update = (id: string, action: 'toggle' | 'snooze' | 'remove'): void => {
    setRemove('')
    void updateReminder(id, action).catch(() => setFailed(true))
  }
  return (
    <div className="flex h-full min-h-0 flex-col">
      <form className="flex flex-wrap gap-1.5 border-b border-[var(--hairline)] p-3" onSubmit={async (e) => {
        e.preventDefault()
        try {
          await addReminder({ title, at: at || undefined })
          setTitle('')
          setAt('')
          setFailed(false)
          setHistory(false)
        } catch { setFailed(true) }
      }}>
        <TextInput className="min-w-32 flex-1" placeholder={t('float.todo')} aria-label={t('float.todo')}
          required maxLength={500} value={title} onChange={(e) => setTitle(e.target.value)} />
        <TextInput className="w-auto" type="datetime-local" aria-label={t('float.time')} title={t('float.time')}
          value={at} onChange={(e) => setAt(e.target.value)} />
        <Button type="submit" variant="primary" disabled={!title.trim()} aria-label={t('float.add')} title={t('float.add')}><Plus size={15} /></Button>
      </form>
      {(failed || error) && <div role="alert" className="p-2 text-[var(--warning)]">{t('float.failed')}</div>}
      <div className="min-h-0 flex-1 overflow-y-auto px-3">
        {items.length === done && !history && <div className="grid h-full place-content-center justify-items-center gap-2 text-[var(--fg-dim)]">
          <Bell size={19} /><span>{t('float.empty')}</span><span>{t('float.example')}</span>
        </div>}
        {items.filter((r) => r.done === history).map((r) => (
          <div key={r.id} className="flex items-center gap-2 border-b border-[var(--hairline)] py-2">
            <Button size="sm" variant="ghost" aria-label={t(history ? 'float.undo' : 'float.done')} title={t(history ? 'float.undo' : 'float.done')}
              onClick={() => update(r.id, 'toggle')}>{history ? <CheckCircle2 size={15} /> : <Circle size={15} />}</Button>
            <div className="min-w-0 flex-1">
              <div className="break-words">{r.title}</div>
              <div className={due(r) ? 'text-[var(--warning)]' : 'text-[var(--fg-dim)]'}>
                {due(r) && <Bell size={12} className="mr-1 inline" />}
                {r.at ? new Date(r.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : t('float.noTime')}
              </div>
            </div>
            {due(r) && <Button size="sm" variant="ghost" onClick={() => update(r.id, 'snooze')}><Clock3 size={13} />{t('float.later')}</Button>}
            {remove === r.id ? <>
              <Button size="sm" onClick={() => setRemove('')}>{t('common.cancel')}</Button>
              <Button size="sm" onClick={() => update(r.id, 'remove')}>{t('float.remove')}</Button>
            </> : <Button size="sm" variant="ghost" aria-label={t('float.remove')} title={t('float.remove')} onClick={() => setRemove(r.id)}><Trash2 size={13} /></Button>}
          </div>
        ))}
      </div>
      <div className="flex items-center justify-between border-t border-[var(--hairline)] px-3 py-1.5 text-[var(--fg-dim)]">
        <span>{t('float.offline')}</span>
        <Button variant="ghost" size="sm" onClick={() => { setHistory(!history); setRemove('') }}>
          {history ? t('float.pending') : t('float.finished')} · {history ? items.length - done : done}
        </Button>
      </div>
    </div>
  )
}
