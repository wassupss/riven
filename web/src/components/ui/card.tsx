import type { HTMLAttributes } from 'react'
import { cn } from '@/lib/utils'

// shadcn/ui-style card: a bordered surface with a header, body and footer.
// Built from riven's tokens so it matches the rest of the app's surfaces.
export function Card({ className, ...rest }: HTMLAttributes<HTMLDivElement>): JSX.Element {
  return (
    <div
      className={cn(
        'my-1.5 overflow-hidden rounded-[var(--radius-md)] border border-[var(--edge)] bg-[var(--bg-2)]',
        className
      )}
      {...rest}
    />
  )
}

export function CardHeader({ className, ...rest }: HTMLAttributes<HTMLDivElement>): JSX.Element {
  return <div className={cn('flex items-center gap-2 px-3 pt-2.5', className)} {...rest} />
}

export function CardTitle({ className, ...rest }: HTMLAttributes<HTMLDivElement>): JSX.Element {
  return (
    <div
      className={cn('min-w-0 text-[length:var(--text-sm)] font-medium text-[var(--fg)]', className)}
      {...rest}
    />
  )
}

export function CardContent({ className, ...rest }: HTMLAttributes<HTMLDivElement>): JSX.Element {
  return <div className={cn('px-3 py-2', className)} {...rest} />
}

export function CardFooter({ className, ...rest }: HTMLAttributes<HTMLDivElement>): JSX.Element {
  return <div className={cn('flex flex-wrap items-center gap-1.5 px-3 pb-2.5', className)} {...rest} />
}
