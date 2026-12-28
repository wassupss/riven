import { Check, Circle, ListChecks } from 'lucide-react'
import { useT } from '../../i18n'
import { TraceLine } from './trace'
import { StatusIcon } from './status-icon'
import type { PlanStep } from '../../lib/cliChat'

export function Plan({ steps, live }: { steps: PlanStep[]; live: boolean }): JSX.Element {
  const t = useT()
  const done = steps.filter((step) => step.status === 'completed').length
  const current = steps.find((step) => step.status === 'in_progress')
  const count = t('clichat.planCount', { done, total: steps.length })
  return (
    <TraceLine
      icon={<ListChecks size={15} aria-hidden />}
      label={t('clichat.plan')}
      description={current?.text ?? steps.find((step) => step.status === 'pending')?.text}
      status={<span className="ui-plan-count">{count}</span>}
    >
      <ol className="ui-plan">
        {steps.map(({ text, status }, i) => (
          <li key={i} data-status={status}>
            {status === 'completed' ? <Check size={14} aria-label={t('clichat.tool.done')} />
              : status === 'in_progress' && live ? <StatusIcon kind="busy" size={14} />
              : <Circle size={12} aria-label={t(status === 'pending' ? 'clichat.planPending' : 'clichat.planCurrent')} />}
            <span>{text}</span>
          </li>
        ))}
      </ol>
    </TraceLine>
  )
}
