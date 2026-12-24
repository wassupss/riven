import { useEffect, useState } from 'react'
import { Bot, ChevronDown, Forward, ListEnd, Pencil, TerminalSquare, X as XIcon } from 'lucide-react'
import { Button, buttonVariants } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { StatusIcon } from '@/components/ui/status-icon'
import { useT } from '../../../i18n'
import type { Delegation } from '../../../state/delegations'
import { scrollWithin } from '../../../lib/scrollWithin'
import { fmtDur } from './format'

// The strips above a chat composer: work going on elsewhere (background
// commands, delegated agents, running subagents) and what is typed but not
// sent yet. Shared by the chat panes.

/** A second-resolution clock, running only while something needs it. */
export function useTicker(on: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!on) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [on])
  return now
}

// Work this pane handed to another agent without waiting (riven_ask_agent
// wait=false). Same row as a background command: something is still going on
// that this conversation will hear back from. Several hand-offs to the same
// agent are one row with a count, timed from the oldest.
export function DelegationChip({ d, count = 1, onDismiss }: { d: Delegation; count?: number; onDismiss?: () => void }): JSX.Element {
  const t = useT()
  const now = useTicker(true)
  return (
    <div className="chat-bgtask chat-delegation" title={t('chat.delegationHint', { what: d.toTitle })}>
      <span className="chat-bgtask-dot" />
      <Forward size={11} />
      <span className="chat-bgtask-state">{t('chat.bgTaskRunning')}</span>
      <span className="chat-bgtask-label">
        {t('chat.delegating')} · {d.toTitle}
      </span>
      {count > 1 && <span className="chat-bgtask-count">×{count}</span>}
      <span className="chat-bgtask-time">{fmtDur(now - d.startedAt)}</span>
      {onDismiss && (
        <button className="chat-bgtask-x" title={t('chat.delegationDismiss')} onClick={onDismiss}>
          <XIcon size={10} />
        </button>
      )}
    </div>
  )
}

// A command the agent left running in the background. It outlives the turn
// that started it, so it gets its own row with its own clock. The state is
// said in words, not implied by a dot.
export function BgTaskChip({ task, since }: { task: { id: string; label: string }; since?: number }): JSX.Element {
  const t = useT()
  const now = useTicker(true)
  return (
    <div className="chat-bgtask" title={t('chat.bgTaskHint', { what: task.label })}>
      <span className="chat-bgtask-dot" />
      <TerminalSquare size={11} />
      <span className="chat-bgtask-state">{t('chat.bgTaskRunning')}</span>
      <span className="chat-bgtask-label">{task.label || t('chat.bgTaskPlain')}</span>
      {since && <span className="chat-bgtask-time">{fmtDur(now - since)}</span>}
    </div>
  )
}

/** More rows than this and the strip folds into one line that opens on a click. */
const WORK_ROWS = 2

// Background commands and delegations above the composer (nothing when empty).
// A lead with a team hands off many things at once: past a couple of rows they
// fold into one line (how many, to whom, the longest running), so the strip
// never pushes the conversation off the pane.
export function WorkStrip({
  tasks,
  since,
  delegations,
  onDismiss
}: {
  tasks: { id: string; label: string }[]
  since?: (id: string) => number | undefined
  delegations: Delegation[]
  /** Take a hand-off off the strip (its answer is still delivered if it comes). */
  onDismiss?: (ids: string[]) => void
}): JSX.Element | null {
  const t = useT()
  const [open, setOpen] = useState(false)
  // One row an agent: its oldest hand-off, and how many it has.
  const groups: { d: Delegation; ids: string[] }[] = []
  for (const d of delegations) {
    const g = groups.find((x) => x.d.to === d.to)
    if (g) g.ids.push(d.id)
    else groups.push({ d, ids: [d.id] })
  }
  const n = tasks.length + groups.length
  const folded = n > WORK_ROWS
  const now = useTicker(folded && !open)
  if (n === 0) return null
  const rows = (
    <>
      {tasks.map((task) => (
        <BgTaskChip key={task.id} task={task} since={since?.(task.id)} />
      ))}
      {groups.map((g) => (
        <DelegationChip key={g.d.id} d={g.d} count={g.ids.length} onDismiss={onDismiss && (() => onDismiss(g.ids))} />
      ))}
    </>
  )
  if (!folded) return <div className="chat-bgtasks">{rows}</div>
  const starts = [...groups.map((g) => g.d.startedAt), ...tasks.map((x) => since?.(x.id) ?? 0)].filter(Boolean)
  const names = [...groups.map((g) => g.d.toTitle), ...tasks.map((x) => x.label || t('chat.bgTaskPlain'))]
  return (
    <div className={`chat-bgtasks folded${open ? ' open' : ''}`}>
      <button className="chat-bgtask chat-bgtask-sum" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="chat-bgtask-dot" />
        <span className="chat-bgtask-state">{t('chat.workRunning', { n })}</span>
        <span className="chat-bgtask-label">{names.join(', ')}</span>
        {!open && starts.length > 0 && <span className="chat-bgtask-time">{fmtDur(now - Math.min(...starts))}</span>}
        <ChevronDown size={11} className="chat-bgtask-chev" />
      </button>
      {open && <div className="chat-bgtask-list">{rows}</div>}
    </div>
  )
}

/** A subagent running right now, for the strip above the composer. */
export interface LiveAgent {
  id: string
  label: string
  steps: number
  /** What it is doing now (its last step), if known. */
  step?: string
  /** When it started, if known: the strip shows how long it has run. */
  since?: number
  quiet?: boolean
  quietFor?: number
}

// A delegated agent's card sits where it appeared in the transcript, which
// stops being visible once the conversation scrolls on; the strip keeps it in
// view, says how long it has run and when it went quiet. A click scrolls to
// its card ([data-agent-id]).
export function AgentsStrip({ agents }: { agents: LiveAgent[] }): JSX.Element | null {
  const t = useT()
  const now = useTicker(agents.some((a) => a.since))
  if (agents.length === 0) return null
  return (
    <div className="chat-agents-live">
      {agents.map((a) => (
        <button
          key={a.id}
          className={`cal-item${a.quiet ? ' quiet' : ''}`}
          title={`${a.label}${a.since ? ` · ${fmtDur(now - a.since)}` : ''}${
            a.quiet && a.quietFor ? ` · ${t('chat.subagent.quiet', { t: fmtDur(a.quietFor) })}` : ''
          }`}
          onClick={() => {
            scrollWithin(document.querySelector(`[data-agent-id="${a.id}"]`), 'center', 'smooth')
          }}
        >
          {a.quiet ? <Bot size={11} /> : <StatusIcon kind="busy" size={11} />}
          <span className="cal-label">{a.label}</span>
          <span className="cal-step">{a.step ?? ''}</span>
          {a.steps > 0 && <span className="cal-steps">{a.steps}</span>}
          {a.since && <span className="cal-time">{fmtDur(now - a.since)}</span>}
        </button>
      ))}
    </div>
  )
}

/** Something typed while a turn was running: sent when its turn comes. */
export interface QueuedItem {
  id: string
  text: string
  /** Images going with it (count), for a message that is only images. */
  images: number
}

// What is typed but not sent yet, in the order it will go out. Above the
// composer with the other "about to happen" strips, not as bubbles in the
// transcript (the transcript is what happened).
export function QueueStrip({
  items,
  sendNowHint,
  onSendNow,
  onEdit,
  onDrop
}: {
  items: QueuedItem[]
  /** What "send now" does in this pane (the chat's own words otherwise). */
  sendNowHint?: string
  onSendNow: (id: string) => void
  /** Back into the composer to change it (taken off the queue). */
  onEdit?: (id: string) => void
  onDrop: (id: string) => void
}): JSX.Element | null {
  const t = useT()
  if (items.length === 0) return null
  const hint = t('chat.queueHead', { n: items.length })
  const multiple = items.length > 1
  const row = (q: QueuedItem, index: number): JSX.Element => {
    const text = q.text || t('chat.queueImageOnly', { n: q.images })
    return (
      <div className="chat-queue-row" key={q.id}>
        {index > 0 ? (
          <span className="chat-queue-index">{index + 1}</span>
        ) : multiple ? (
          <CollapsibleTrigger
            className={buttonVariants({ size: 'sm', variant: 'ghost', className: 'chat-queue-label' })}
            title={hint}
          >
            {t('chat.queueCount', { n: items.length })}<ChevronDown size={12} />
          </CollapsibleTrigger>
        ) : (
          <span className="chat-queue-label" title={hint}><ListEnd size={13} />{t('chat.queued')}</span>
        )}
        <span className="chat-queue-text" title={text}>{text}</span>
        <Button size="sm" variant="ghost" className="chat-queue-send" title={sendNowHint ?? t('chat.sendNowHint')}
          aria-label={t('chat.sendNow')} onClick={() => onSendNow(q.id)}>
          <Forward size={13} /><span>{t('chat.sendNow')}</span>
        </Button>
        {onEdit && (
          <Button size="sm" variant="ghost" className="chat-queue-icon" title={t('chat.editQueued')}
            aria-label={t('chat.editQueued')} onClick={() => onEdit(q.id)}>
            <Pencil size={12} />
          </Button>
        )}
        <Button size="sm" variant="ghost" className="chat-queue-icon" title={t('chat.dropQueued')}
          aria-label={t('chat.dropQueued')} onClick={() => onDrop(q.id)}>
          <XIcon size={14} />
        </Button>
      </div>
    )
  }
  return (
    <Collapsible className="chat-queue" key={multiple ? 'many' : 'one'}>
      {row(items[0], 0)}
      {multiple && (
        <CollapsibleContent>{items.slice(1).map((item, i) => row(item, i + 1))}</CollapsibleContent>
      )}
    </Collapsible>
  )
}
