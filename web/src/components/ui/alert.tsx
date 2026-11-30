import { cva, type VariantProps } from 'class-variance-authority'
import type { HTMLAttributes } from 'react'
import { cn } from '@/lib/utils'

// shadcn/ui-style alert, in riven's tokens. Warnings and errors get a tinted
// fill and a coloured edge; the plain one is a quiet box for information.
export const alertVariants = cva(
  'relative flex w-full items-start gap-2 rounded-[var(--radius-md)] border px-3 py-2 text-[length:var(--text-xs)] leading-[1.55] text-[var(--fg)] [&>svg]:mt-[2px] [&>svg]:shrink-0',
  {
    variants: {
      variant: {
        default: 'border-[var(--edge)] bg-[var(--bg-2)] text-[var(--fg-dim)]',
        warning:
          'border-[color-mix(in_srgb,var(--warning)_45%,transparent)] bg-[color-mix(in_srgb,var(--warning)_9%,var(--bg-2))] [&>svg]:text-[var(--warning)]',
        destructive:
          'border-[color-mix(in_srgb,var(--danger)_45%,transparent)] bg-[color-mix(in_srgb,var(--danger)_9%,var(--bg-2))] [&>svg]:text-[var(--danger)]'
      }
    },
    defaultVariants: { variant: 'default' }
  }
)

export type AlertProps = HTMLAttributes<HTMLDivElement> & VariantProps<typeof alertVariants>

export function Alert({ variant, className, ...rest }: AlertProps): JSX.Element {
  // Only a destructive alert is announced; the rest sit still in the transcript.
  const role = variant === 'destructive' ? 'alert' : undefined
  return <div role={role} className={cn(alertVariants({ variant }), className)} {...rest} />
}
