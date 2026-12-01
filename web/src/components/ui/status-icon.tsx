import { CircleAlert, CircleCheck, LoaderCircle } from 'lucide-react'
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
  const Icon = kind === 'busy' ? LoaderCircle : kind === 'attn' ? CircleAlert : CircleCheck
  return (
    <span
      role="img"
      aria-label={LABEL[kind]}
      title={LABEL[kind]}
      className={cn('inline-flex flex-none', tone, className)}
    >
      <Icon size={size} className={kind === 'busy' ? 'animate-spin' : undefined} />
    </span>
  )
}
