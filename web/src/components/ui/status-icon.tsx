import { CircleAlert, CircleCheck } from 'lucide-react'
import { cn } from '@/lib/utils'

// One vocabulary for "what is this pane or workspace doing", used everywhere a
// status shows (workspace rows, terminal and chat tabs, agent rows). Idle draws
// nothing: silence is the resting state, so anything visible means something.
export type StatusKind = 'idle' | 'busy' | 'attn' | 'done'

const LABEL: Record<Exclude<StatusKind, 'idle'>, string> = {
  busy: 'Working',
  attn: 'Needs you',
  done: 'Finished'
}

export function StatusIcon({
  kind,
  size = 12,
  className
}: {
  kind: StatusKind
  size?: number
  className?: string
}): JSX.Element | null {
  if (kind === 'idle') return null
  const tone =
    kind === 'busy' ? 'text-[var(--accent-2)]' : kind === 'attn' ? 'text-[var(--warning)]' : 'text-[var(--success)]'
  const Icon = kind === 'attn' ? CircleAlert : CircleCheck
  return (
    <span
      role="img"
      aria-label={LABEL[kind]}
      title={LABEL[kind]}
      className={cn('inline-flex flex-none', tone, className)}
    >
      {kind === 'busy' ? (
        <svg className="status-wave" width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden>
          <rect x="1" y="4" width="3" height="8" rx="1.5" />
          <rect x="6.5" y="1" width="3" height="14" rx="1.5" />
          <rect x="12" y="4" width="3" height="8" rx="1.5" />
        </svg>
      ) : <Icon size={size} />}
    </span>
  )
}
