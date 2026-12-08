import { describe, it, expect } from 'vitest'
import { glanceAccounts, hasUsage, oddWindowDays, sessionHours, pickAccount, tightestLimit, toneOf, type AccountUsage, type PlanLimit } from './usage'

const limit = (usedPct: number): PlanLimit => ({ usedPct, resetsAt: null })
const limits = (session: PlanLimit | null, weekly: PlanLimit | null): AccountUsage['limits'] => ({
  session,
  weekly
})

const acct = (id: string, cli: 'claude' | 'codex', limits?: AccountUsage['limits']): AccountUsage => ({
  id,
  cli,
  label: id,
  today: null,
  limits: limits ?? null
})

describe('pickAccount', () => {
  const work = acct('work', 'claude')
  const personal = acct('personal', 'claude')
  const codex = acct('codex', 'codex')

  it("uses the workspace's own profile when it has one", () => {
    expect(
      pickAccount([work, personal], {
        byWorkspace: { '/w/a': 'personal' },
        globalId: 'work',
        workspace: '/w/a'
      })?.id
    ).toBe('personal')
  })

  it('falls back to the global default for a workspace with no override', () => {
    expect(
      pickAccount([work, personal], { byWorkspace: {}, globalId: 'personal', workspace: '/w/b' })?.id
    ).toBe('personal')
  })

  // The override names a profile that has been deleted since: show something
  // real rather than nothing.
  it('falls back to a claude account when the wanted id is gone', () => {
    expect(
      pickAccount([work, codex], { byWorkspace: { '/w/a': 'deleted' }, globalId: null, workspace: '/w/a' })
        ?.id
    ).toBe('work')
  })

  it('has nothing to show before any account has reported', () => {
    expect(pickAccount([], { byWorkspace: {}, globalId: 'work', workspace: '/w/a' })).toBeNull()
  })
})

describe('tightestLimit', () => {
  // A weekly figure shown while the 5-hour session is nearly spent would be
  // reassuring and wrong — the session is what stops you working.
  it('picks the more-used of the two windows', () => {
    expect(tightestLimit(acct('x', 'claude', limits(limit(92), limit(40))))?.usedPct).toBe(92)
    expect(tightestLimit(acct('y', 'claude', limits(limit(10), limit(75))))?.usedPct).toBe(75)
  })

  it('uses whichever single window the account reports', () => {
    expect(tightestLimit(acct('x', 'codex', limits(null, limit(33))))?.usedPct).toBe(33)
    expect(tightestLimit(acct('x', 'claude', limits(limit(12), null)))?.usedPct).toBe(12)
  })

  it('has no bar to draw when the plan reports no window', () => {
    expect(tightestLimit(acct('x', 'claude'))).toBeNull()
    expect(tightestLimit(acct('x', 'claude', limits(null, null)))).toBeNull()
    expect(tightestLimit(null)).toBeNull()
  })
})

describe('glanceAccounts', () => {
  const opts = { byWorkspace: { '/w/a': 'personal' }, globalId: 'work', workspace: '/w/a' }
  const work = acct('work', 'claude', limits(limit(10), limit(20)))
  const personal = acct('personal', 'claude', limits(limit(30), limit(40)))
  const codex = acct('codex', 'codex', limits(null, limit(5)))

  // The bug: the status bar drew one account, so Codex never appeared.
  it("reads out the workspace's Claude account and Codex", () => {
    expect(glanceAccounts([work, personal, codex], opts).map((a) => a.id)).toEqual(['personal', 'codex'])
  })

  it('leaves out an agent with nothing to show', () => {
    expect(glanceAccounts([work, acct('codex', 'codex')], { ...opts, workspace: null }).map((a) => a.id)).toEqual(['work'])
  })

  it('shows Codex alone for someone who only runs Codex', () => {
    expect(glanceAccounts([acct('claude', 'claude'), codex], { byWorkspace: {} }).map((a) => a.id)).toEqual(['codex'])
  })

  it('never lets Codex stand in for the Claude account', () => {
    expect(glanceAccounts([codex], { byWorkspace: {} }).map((a) => a.cli)).toEqual(['codex'])
  })
})

describe('hasUsage', () => {
  it('is a plan window or tokens today', () => {
    expect(hasUsage(acct('a', 'claude'))).toBe(false)
    expect(hasUsage(null)).toBe(false)
    expect(hasUsage(acct('a', 'codex', limits(null, limit(0))))).toBe(true)
    expect(hasUsage({ ...acct('a', 'codex'), today: { totalCost: 0, totalTokens: 12, perModel: [] } })).toBe(true)
  })
})

describe('oddWindowDays', () => {
  it('is only for a Codex window that is not a week', () => {
    expect(oddWindowDays({ ...acct('codex', 'codex'), codexWindowMinutes: 10080 })).toBe(0)
    expect(oddWindowDays({ ...acct('codex', 'codex'), codexWindowMinutes: 4320 })).toBe(3)
    expect(oddWindowDays({ ...acct('codex', 'codex'), codexWindowMinutes: null })).toBe(0)
    expect(oddWindowDays({ ...acct('c', 'claude'), codexWindowMinutes: 4320 })).toBe(0)
  })
})

describe('toneOf', () => {
  it('follows what is left, whichever way the number is shown', () => {
    expect(toneOf(limit(10))).toBe('ok')
    expect(toneOf(limit(50))).toBe('ok')
    expect(toneOf(limit(51))).toBe('warn')
    expect(toneOf(limit(81))).toBe('danger')
  })
})

describe('sessionHours', () => {
  it("is five unless Codex's log gives the short window another length", () => {
    expect(sessionHours(acct('c', 'claude'))).toBe(5)
    expect(sessionHours(acct('codex', 'codex'))).toBe(5)
    expect(sessionHours({ ...acct('codex', 'codex'), codexSessionMinutes: 1440 })).toBe(24)
    expect(sessionHours({ ...acct('c', 'claude'), codexSessionMinutes: 1440 })).toBe(5)
  })
})
