import type { HTMLAttributes, ReactNode } from 'react'
import { ShieldAlert } from 'lucide-react'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button, type ButtonProps } from '@/components/ui/button'
import { cn } from '@/lib/utils'

// shadcn AI Elements "Confirmation", in riven's tokens: an agent asks the person
// to approve an action. The alert stacks a title row (what is asked, and the
// approval state), the request body, and the actions on the right.

export function Confirmation({ className, ...rest }: HTMLAttributes<HTMLDivElement>): JSX.Element {
  return <Alert variant="warning" className={cn('flex-col items-stretch gap-2 px-3 py-2.5', className)} {...rest} />
}

/** The title row: the question, and a badge that says it waits for the person. */
export function ConfirmationTitle({
  children,
  state,
  stateLabel
}: {
  children: ReactNode
  state: 'requested'
  stateLabel: string
}): JSX.Element {
  return (
    <div className="flex min-w-0 items-center gap-2" data-state={state}>
      <ShieldAlert size={13} className="shrink-0 text-[var(--warning)]" aria-hidden />
      <span className="min-w-0 flex-1 truncate font-medium text-[var(--fg)]">{children}</span>
      <Badge variant="warning" className="shrink-0">
        {stateLabel}
      </Badge>
    </div>
  )
}

/** The body of the request: what the agent wants to run, as the CLI showed it. */
export function ConfirmationRequest({ className, ...rest }: HTMLAttributes<HTMLDivElement>): JSX.Element {
  return <div className={cn('min-w-0 text-[var(--fg-dim)]', className)} {...rest} />
}

/** The actions, pushed to the right edge; the first one is the primary choice. */
export function ConfirmationActions({ className, ...rest }: HTMLAttributes<HTMLDivElement>): JSX.Element {
  return <div className={cn('flex flex-wrap items-center justify-end gap-1.5', className)} {...rest} />
}

export function ConfirmationAction({ size = 'sm', ...rest }: ButtonProps): JSX.Element {
  return <Button size={size} {...rest} />
}
