import { ArrowRight, Dot } from 'lucide-react'
import { useT } from '../../../i18n'
import { cn } from '@/lib/utils'
import { shortStep, type AgentProgress } from '../../../lib/cliChat'

export function AgentLine({ a }: { a: AgentProgress }): JSX.Element {
  const t = useT()
  const steps = a.steps ?? []
  const current = !a.done && a.lastTool
  // The last tool is also recorded as the final step. Pin it above the
  // scrollable history while the agent runs, without showing it twice.
  const history = current && steps.at(-1) === current ? steps.slice(0, -1) : steps
  return (
    <div className={cn('cli-chat-agent', a.done && 'done')}>
      <div className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 truncate font-medium text-[var(--fg)]">{a.agentType || a.description}</span>
        <span className="sr-only">{t(a.done ? 'clichat.agent.done' : 'clichat.agent.running')}</span>
        {a.description && a.agentType && <span className="min-w-0 truncate" title={a.description}>{a.description}</span>}
      </div>
      {current && <div className="cli-chat-agent-last" title={current}>
        <ArrowRight size={13} aria-hidden /><span>{shortStep(current)}</span>
      </div>}
      {history.length > 0 && (
        <ol className="cli-chat-agent-steps">
          {history.map((step, i) => (
            <li key={i} title={step}><Dot size={14} aria-hidden /><span>{shortStep(step)}</span></li>
          ))}
        </ol>
      )}
      {a.lastText && <div className="cli-chat-agent-text">{a.lastText}</div>}
    </div>
  )
}
