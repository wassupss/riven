import { cva, type VariantProps } from 'class-variance-authority'
import type { HTMLAttributes } from 'react'
import { cn } from '@/lib/utils'

// shadcn/ui-style badge: a small label for a state, never for an action.
export const badgeVariants = cva(
  'inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-[1px] text-[length:var(--text-xs)] font-medium',
  {
    variants: {
      variant: {
        default: 'border-[var(--edge)] bg-[var(--hover)] text-[var(--fg-dim)]',
        warning:
          'border-[color-mix(in_srgb,var(--warning)_45%,transparent)] text-[var(--warning)]',
        destructive:
          'border-[color-mix(in_srgb,var(--danger)_45%,transparent)] text-[var(--danger)]'
      }
    },
    defaultVariants: { variant: 'default' }
  }
)

export function Badge({
  variant,
  className,
  ...rest
}: HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>): JSX.Element {
  return <span className={cn(badgeVariants({ variant }), className)} {...rest} />
}
