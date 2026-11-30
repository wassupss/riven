import { Badge } from '@/components/ui/badge'
import { useT } from '../../../i18n'
import { cn } from '@/lib/utils'
import type { AgentProgress } from '../../../lib/cliChat'

// A subagent under its Agent/Task call: one compact row (its name, a status
// badge, and how many tools it ran), then the tool it is on and its last words.
export function AgentLine({ a }: { a: AgentProgress }): JSX.Element {
  const t = useT()
  return (
    <div className={cn('cli-chat-agent', a.done && 'done')}>
      <div className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 shrink truncate font-medium text-[var(--fg)]">{a.agentType || a.description}</span>
        <Badge variant="default" className={cn('shrink-0', a.done ? 'text-[var(--fg-dim)]' : 'text-[var(--fg)]')}>
          {a.done ? t('clichat.agent.done') : t('clichat.agent.running')}
        </Badge>
        <span className="shrink-0 whitespace-nowrap text-[var(--fg-dim)]">
          {t('clichat.agent.tools', { n: a.tools })}
        </span>
      </div>
      {!a.done && a.lastTool && <span className="cli-chat-agent-last">{a.lastTool}</span>}
      {a.lastText && <span className="cli-chat-agent-text">{a.lastText}</span>}
    </div>
  )
}
