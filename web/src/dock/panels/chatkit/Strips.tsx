import { useEffect, useState } from 'react'
import { Popover } from 'radix-ui'
import { Bot, ChevronDown, Layers, Forward, ListEnd, Pencil, TerminalSquare, X as XIcon } from 'lucide-react'
import { Button, buttonVariants } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { StatusIcon } from '@/components/ui/status-icon'
import { useT } from '../../../i18n'
import type { Delegation } from '../../../state/delegations'
import { scrollWithin } from '../../../lib/scrollWithin'
import { fmtDur } from './format'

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

// Keep the list in this pane so agent links resolve against its transcript.
// Radix mounts the task clocks only while the details are open.
export function WorkStrip({
  agents,
  tasks,
  since,
  delegations,
  onDismiss
}: {
  agents: LiveAgent[]
  tasks: { id: string; label: string }[]
  since?: (id: string) => number | undefined
  delegations: Delegation[]
  /** Take a hand-off off the strip (its answer is still delivered if it comes). */
  onDismiss?: (ids: string[]) => void
}): JSX.Element | null {
  const t = useT()
  const n = agents.length + tasks.length + delegations.length
  if (!n) return null
  const label = t('clichat.background', { n })
  const groups: { d: Delegation; ids: string[] }[] = []
  for (const d of delegations) {
    const g = groups.find((x) => x.d.to === d.to)
    if (g) g.ids.push(d.id)
    else groups.push({ d, ids: [d.id] })
  }
  return (
    <Popover.Root>
      <Popover.Trigger className={buttonVariants({ variant: 'ghost', size: 'sm', className: 'cli-work-toggle' })}
        title={label} aria-label={label}>
        <Layers size={13} />
        <span>{label}</span><b aria-hidden="true">{n}</b>
        <ChevronDown size={12} />
      </Popover.Trigger>
      <Popover.Content side="top" align="end" sideOffset={6} className="cli-work-list" aria-label={label}>
        <AgentsStrip agents={agents} />
        {groups.length + tasks.length > 0 && (
          <div className="chat-bgtasks">
            {tasks.map((task) => (
              <BgTaskChip key={task.id} task={task} since={since?.(task.id)} />
            ))}
            {groups.map((g) => (
              <DelegationChip key={g.d.id} d={g.d} count={g.ids.length} onDismiss={onDismiss && (() => onDismiss(g.ids))} />
            ))}
          </div>
        )}
      </Popover.Content>
    </Popover.Root>
  )
}

/** A subagent running right now, for the activity footer. */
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
function AgentsStrip({ agents }: { agents: LiveAgent[] }): JSX.Element | null {
  const t = useT()
  const now = useTicker(agents.some((a) => a.since))
  if (agents.length === 0) return null
  return (
    <div className="chat-agents-live">
      {agents.map((a) => (
        <Popover.Close
          key={a.id}
          className={`cal-item${a.quiet ? ' quiet' : ''}`}
          title={`${a.label}${a.since ? ` · ${fmtDur(now - a.since)}` : ''}${
            a.quiet && a.quietFor ? ` · ${t('chat.subagent.quiet', { t: fmtDur(a.quietFor) })}` : ''
          }`}
          onClick={(e) => {
            const root = e.currentTarget.closest('.cli-chat-body') ?? e.currentTarget.ownerDocument
            const row = root.querySelector(`[data-agent-id="${CSS.escape(a.id)}"]`)
            row?.querySelector<HTMLButtonElement>(':scope > .ui-trace-row[aria-expanded="false"]')?.click()
            requestAnimationFrame(() => scrollWithin(row, 'center', 'smooth'))
          }}
        >
          {a.quiet ? <Bot size={11} /> : <StatusIcon kind="busy" size={11} />}
          <span className="cal-label">{a.label}</span>
          <span className="cal-step">{a.step ?? ''}</span>
          {a.steps > 0 && <span className="cal-steps">{a.steps}</span>}
          {a.since && <span className="cal-time">{fmtDur(now - a.since)}</span>}
        </Popover.Close>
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

// What is typed but not sent yet, in the order it will go out.
export function QueueStrip({
  items,
  sendNowHint,
  sendNowDisabled,
  onSendNow,
  onEdit,
  onDrop
}: {
  items: QueuedItem[]
  /** What "send now" does in this pane (the chat's own words otherwise). */
  sendNowHint?: string
  sendNowDisabled?: boolean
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
        <Button size="sm" variant="ghost" className="chat-queue-send" disabled={sendNowDisabled} title={sendNowHint ?? t('chat.sendNowHint')}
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
    <Collapsible className="chat-queue" role="group" aria-label={hint} key={multiple ? 'many' : 'one'}>
      {row(items[0], 0)}
      {multiple && (
        <CollapsibleContent className="chat-queue-more">{items.slice(1).map((item, i) => row(item, i + 1))}</CollapsibleContent>
      )}
    </Collapsible>
  )
}
