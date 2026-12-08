import { useEffect } from 'react'
import { PinOff } from 'lucide-react'
import { hasUsage, useUsage } from '../state/usage'
import UsageAccounts from './UsageAccounts'
import { useSettings } from '../state/settings'
import { useT } from '../i18n'

// Pinned usage view — lives at the bottom of the left sidebar for people who want
// it always in view. Shares the usage store with the status-bar widget.
export default function UsagePinned(): JSX.Element | null {
  const t = useT()
  const accounts = useUsage((s) => s.accounts)
  const setSetting = useSettings((s) => s.set)
  useEffect(() => {
    const u = useUsage.getState()
    u.acquire()
    return () => u.release()
  }, [])
  // Any agent with something to show, not just Claude Code: someone who only
  // runs Codex has a budget too.
  if (!accounts.some(hasUsage)) return null

  return (
    <div className="usage-pinned">
      {/* No "Usage" label: each row below now names its own agent (Claude Code,
          Codex) and carries its own bar, so a heading that repeats the panel's
          purpose only costs a line. */}
      <div className="usage-pinned-head">
        <button
          className="usage-pin"
          title={t('usage.unpin')}
          aria-label={t('usage.unpin')}
          onClick={() => setSetting({ usagePinned: false })}
        >
          <PinOff size={12} />
        </button>
      </div>
      <UsageAccounts />
    </div>
  )
}
