import { cva, type VariantProps } from 'class-variance-authority'
import type { ButtonHTMLAttributes } from 'react'
import { cn } from '@/lib/utils'

// shadcn/ui-style button. The values are riven's own (the control height, text
// size, radius, border and hover tokens), so it looks exactly like the old
// .ui-btn it replaces; see styles.css for the rules this stands in for.
//
// size "sm" is the old .btn-small: a smaller raised chip, its primary fill in
// the accent. Its colours are compound variants, so they win over the base.
export const buttonVariants = cva(
  'inline-flex h-[var(--ctl-h)] box-border cursor-pointer select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--radius-sm)] border border-[var(--edge)] bg-[var(--bg-2)] px-2.5 font-[inherit] text-[length:var(--text-sm)] text-[var(--fg)] transition-[background,border-color,box-shadow] duration-[var(--dur-fast)] ease-[ease] active:translate-y-[0.5px] disabled:translate-y-0 disabled:cursor-default disabled:opacity-45',
  {
    variants: {
      variant: {
        default: 'hover:border-[var(--edge-strong)] hover:bg-[var(--hover-strong)]',
        primary: 'border-[var(--primary)] bg-[var(--primary)] text-[var(--primary-fg)] hover:bg-[var(--primary-hover)]',
        ghost: 'border-transparent bg-transparent hover:bg-[var(--hover)]'
      },
      size: {
        default: '',
        sm: 'rounded-[var(--radius-sm)] px-[9px] text-[length:var(--text-sm)] font-medium shadow-[var(--lift)] disabled:opacity-40'
      }
    },
    compoundVariants: [
      // No fill, so no lift: the shadow alone drew a faint box round the label.
      { size: 'sm', variant: 'ghost', class: 'shadow-none' },
      {
        size: 'sm',
        variant: 'default',
        class: 'border-[var(--edge)] bg-[var(--hover)] text-[var(--fg)] hover:border-[var(--edge-strong)] hover:bg-[var(--hover-strong)]'
      },
      {
        size: 'sm',
        variant: 'primary',
        class:
          'border-transparent bg-[var(--primary)] font-semibold text-[var(--primary-fg)] hover:border-transparent hover:bg-[var(--primary-hover)]'
      }
    ],
    defaultVariants: { variant: 'default', size: 'default' }
  }
)

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof buttonVariants>

export function Button({ variant, size, className, ...rest }: ButtonProps): JSX.Element {
  return <button className={cn(buttonVariants({ variant, size }), className)} {...rest} />
}
