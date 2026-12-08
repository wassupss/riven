import type { ReactNode } from 'react'
import { Info, OctagonAlert, TriangleAlert } from 'lucide-react'
import { Alert, type AlertProps } from '@/components/ui/alert'
import { cn } from '@/lib/utils'

// A note in the CLI transcript, drawn with the shared Alert. The level picks the
// tint: an error is destructive, a retry or an update is a warning, the rest are
// quiet information.
export function CliNote({
  level,
  className,
  children
}: {
  level: string
  className?: string
  children: ReactNode
}): JSX.Element {
  const variant: AlertProps['variant'] =
    level === 'error' ? 'destructive' : level === 'retry' || level === 'update' || level === 'unsent' || level === 'switched' ? 'warning' : 'default'
  const icon =
    variant === 'destructive' ? (
      <OctagonAlert size={13} />
    ) : variant === 'warning' ? (
      <TriangleAlert size={13} />
    ) : (
      <Info size={13} />
    )
  return (
    <Alert variant={variant} className={cn('whitespace-pre-wrap break-words', className)}>
      {icon}
      <span className="min-w-0">{children}</span>
    </Alert>
  )
}
