import type { ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './collapsible'

export function TraceLine({ icon, label, description, status, agentId, children }: {
  icon: ReactNode
  label: string
  description?: string
  status?: ReactNode
  agentId?: string
  children: ReactNode
}): JSX.Element {
  return (
    <Collapsible className="ui-trace" data-agent-id={agentId}>
      <CollapsibleTrigger className="ui-trace-row" title={[label, description].filter(Boolean).join(' · ')}>
        {icon}
        <span className="ui-trace-label">{label}</span>
        <span className="ui-trace-description">{description}</span>
        {status}
        <ChevronRight className="ui-trace-chevron" size={14} aria-hidden />
      </CollapsibleTrigger>
      <CollapsibleContent className="ui-trace-body">{children}</CollapsibleContent>
    </Collapsible>
  )
}
