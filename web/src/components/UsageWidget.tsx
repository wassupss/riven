import { useEffect, useRef, useState } from 'react'
import { Pin } from 'lucide-react'
import {
  useUsage,
  resetIn,
  used,
  remaining,
  toneOf,
  fmtTokens,
  glanceAccounts,
  oddWindowDays,
  type AccountUsage,
  type PlanLimit
} from '../state/usage'
import { useSettings } from '../state/settings'
import { useSession } from '../state/session'
import UsageAccounts from './UsageAccounts'
import { useT } from '../i18n'

// Status-bar usage: every agent with a budget (the Claude account this
// workspace runs as, then Codex), each with its plan windows as a small bar
// and a number. Click for the full readout; it can be pinned to the sidebar.
export default function UsageWidget(): JSX.Element | null {
  const t = useT()
  const pinned = useSettings((s) => s.settings.usagePinned)
  const setSetting = useSettings((s) => s.set)
  const accounts = useUsage((s) => s.accounts)
  const byWorkspace = useSettings((s) => s.settings.claudeProfileByWorkspace)
  const globalId = useSettings((s) => s.settings.claudeProfileId)
  const activeWorkspace = useSession((s) => s.activeWorkspace)
  // Every hook stays above the early return below: a hook after a conditional
  // return changes the hook count when the widget flips empty->has-data (first
  // launch / post-login), which crashes the whole React tree.
  const showUsed = useSettings((s) => s.settings.usageShowUsed)
  // Poll usage only while this widget is mounted (see useUsage.acquire).
  useEffect(() => {
    const u = useUsage.getState()
    u.acquire()
    return () => u.release()
  }, [])
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLSpanElement>(null)
  // Open, it closes like any other popover: a click elsewhere, or Escape.
  useEffect(() => {
    if (!open) return
    const down = (e: MouseEvent): void => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', down, true)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('mousedown', down, true)
      document.removeEventListener('keydown', key)
    }
  }, [open])

  const shown = glanceAccounts(accounts, { byWorkspace, globalId, workspace: activeWorkspace })
  // When pinned to the sidebar, hide the compact status-bar copy.
  if (pinned || !shown.length) return null

  const nameOf = (a: AccountUsage): string => (a.cli === 'codex' ? t('usage.cli.codex') : t('usage.cli.claude'))
  const windowsOf = (a: AccountUsage): Array<{ key: string; label: string; l: PlanLimit }> => {
    const days = oddWindowDays(a)
    return [
      a.limits?.session && { key: 'session', label: t('usage.sessionShort'), l: a.limits.session },
      a.limits?.weekly && {
        key: 'weekly',
        label: days ? t('usage.daysShort', { d: String(days) }) : t('usage.weeklyShort'),
        l: a.limits.weekly
      }
    ].filter(Boolean) as Array<{ key: string; label: string; l: PlanLimit }>
  }
  const val = (l: PlanLimit): number => (showUsed ? used(l) : remaining(l))
  // No plan window to draw: what was spent today stands in for it.
  const spent = (a: AccountUsage): string =>
    a.cli === 'claude' ? `$${(a.today?.totalCost ?? 0).toFixed(2)}` : fmtTokens(a.today?.totalTokens ?? 0)

  const describe = (label: string, l: PlanLimit): string => {
    const v = val(l)
    const reset = resetIn(l.resetsAt)
    return [
      `${label} ${showUsed ? t('usage.usedPct', { n: v }) : t('usage.leftPct', { n: v })}`,
      reset ? `(${t('usage.resetIn', { t: reset })})` : ''
    ]
      .filter(Boolean)
      .join(' ')
  }
  const title = shown
    .map((a) => {
      const ws = windowsOf(a)
      return `${nameOf(a)}: ${ws.length ? ws.map((w) => describe(w.label, w.l)).join(', ') : spent(a)}`
    })
    .join('\n')

  return (
    <span
      ref={root}
      className={`status-item click usage-item${open ? ' open' : ''}`}
      title={open ? undefined : title}
      onClick={() => setOpen((o) => !o)}
    >
      {shown.map((a) => {
        const ws = windowsOf(a)
        return (
          <span key={a.id} className="usage-group">
            <span className="usage-agent">{nameOf(a)}</span>
            {ws.length ? (
              ws.map((w) => {
                const v = val(w.l)
                return (
                  <span key={w.key} className={`usage-window tone-${toneOf(w.l)}`}>
                    <span className="usage-window-label">{w.label}</span>
                    <span className="usage-track">
                      <span className="usage-track-fill" style={{ width: `${v}%` }} />
                    </span>
                    <span className="usage-pct">{v}%</span>
                  </span>
                )
              })
            ) : (
              <span className="usage-pct">{spent(a)}</span>
            )}
          </span>
        )
      })}
      {open && (
        <div className="usage-pop usage-pop-left" onClick={(e) => e.stopPropagation()}>
          {/* The one choice that changes every number here, right where the
              numbers are: are they what was spent, or what is left. */}
          <div className="usage-pop-bar">
            <div className="usage-mode" role="group">
              {([true, false] as const).map((u) => (
                <button
                  key={String(u)}
                  className={showUsed === u ? 'on' : ''}
                  aria-pressed={showUsed === u}
                  onClick={() => setSetting({ usageShowUsed: u })}
                >
                  {u ? t('usage.showUsed') : t('usage.showLeft')}
                </button>
              ))}
            </div>
            <button
              className="usage-pin"
              title={t('usage.pin')}
              aria-label={t('usage.pin')}
              onClick={() => {
                setSetting({ usagePinned: true })
                setOpen(false)
              }}
            >
              <Pin size={12} />
            </button>
          </div>
          {/* Per account: which agent, its plan windows, today's spend and
              what it went on. */}
          <UsageAccounts />
          <div className="usage-note">{t('usage.estimate')}</div>
        </div>
      )}
    </span>
  )
}
