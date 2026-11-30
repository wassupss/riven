import type { ComponentProps, ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { cn } from '@/lib/utils'

// shadcn AI Elements "Reasoning": a model's thinking, folded under a short
// header. Closed by default; the chevron turns when it opens (data-state).

export function Reasoning({ className, ...rest }: ComponentProps<typeof Collapsible>): JSX.Element {
  return (
    <Collapsible
      className={cn('min-w-0 text-[length:var(--text-xs)] text-[var(--fg-dim)]', className)}
      {...rest}
    />
  )
}

export function ReasoningTrigger({ label }: { label: ReactNode }): JSX.Element {
  return (
    <CollapsibleTrigger className="group flex w-full min-w-0 cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-left font-[inherit] text-[length:var(--text-xs)] text-[var(--fg-dim)] hover:text-[var(--fg)]">
      <ChevronRight
        size={12}
        className="shrink-0 transition-transform duration-[var(--dur-fast)] group-data-[state=open]:rotate-90"
        aria-hidden
      />
      <span>{label}</span>
    </CollapsibleTrigger>
  )
}

export function ReasoningContent({ className, children }: { className?: string; children: ReactNode }): JSX.Element {
  return (
    <CollapsibleContent
      className={cn(
        'mt-1.5 ml-[18px] max-h-[320px] overflow-auto whitespace-pre-wrap break-words leading-[1.5]',
        className
      )}
    >
      {children}
    </CollapsibleContent>
  )
}
