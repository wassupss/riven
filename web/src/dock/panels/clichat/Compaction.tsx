import { useState } from 'react'
import { ChevronDown, ChevronsDownUp } from 'lucide-react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { useT } from '../../../i18n'
import { tokens } from '../../../lib/cliChat'
import { useTicker } from '../chatkit/Strips'
import { fmtDur } from '../chatkit/format'

export function CompactStatus(): JSX.Element {
  const t = useT()
  const [start] = useState(Date.now)
  const now = useTicker(true)
  const label = t('clichat.compacting')
  return (
    <div className="cli-compact-live" role="status" title={label}>
      <ChevronsDownUp size={16} aria-hidden />
      <span className="cli-compact-label">{label}</span>
      <span className="cli-compact-pulse" aria-hidden />
      <span className="chat-foot-live" aria-live="off">{fmtDur(now - start)}</span>
    </div>
  )
}

export function CompactBoundary({ trigger, preTokens, summary }: {
  trigger: string
  preTokens: number
  summary?: string
}): JSX.Element {
  const t = useT()
  const label = t(trigger === 'manual' ? 'clichat.compact.manual' : 'clichat.compact.auto')
  const count = preTokens > 0 ? t('clichat.compactBefore', { tokens: tokens(preTokens) }) : ''
  const row = (
    <>
      <ChevronsDownUp size={15} aria-hidden />
      <span className="cli-compact-label">{label}</span>
      {count && <span className="cli-compact-count">{count}</span>}
      <span className="cli-compact-rule" aria-hidden />
      {summary && <span className="cli-compact-toggle">{t('clichat.compactShow')}<ChevronDown size={12} aria-hidden /></span>}
    </>
  )
  if (!summary) return <div className="cli-compact-row" title={count || undefined}>{row}</div>
  return (
    <Collapsible className="cli-compact">
      <CollapsibleTrigger className="cli-compact-row" title={[label, count].filter(Boolean).join(' · ')}>
        {row}
      </CollapsibleTrigger>
      <CollapsibleContent className="cli-compact-summary">{summary}</CollapsibleContent>
    </Collapsible>
  )
}
