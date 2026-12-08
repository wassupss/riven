import { isPageHidden } from '../lib/windowVisibility'
import { create } from 'zustand'
import { getSettings, useSettings } from './settings'
import { setCodexModels } from '../lib/models'

export interface ModelUsage {
  model: string
  input: number
  output: number
  cacheWrite: number
  cacheRead: number
  cost: number
}
export interface UsageToday {
  totalCost: number
  totalTokens: number
  perModel: ModelUsage[]
  // With no per-model breakdown (Codex): how much of totalTokens was cached
  // input, so the pet can weigh it like any cache read (pet.ts foodOf).
  cacheRead?: number
}
export interface PlanLimit {
  usedPct: number
  resetsAt: string | null
}
export interface UsageLimits {
  session: PlanLimit | null
  weekly: PlanLimit | null
  stale?: boolean
  at?: number
}

// One entry per account riven knows about. `id` is the Claude profile id, or
// 'claude' when the user has no profiles (a single default login).
export interface AccountUsage {
  id: string
  cli: 'claude' | 'codex'
  label: string
  today: UsageToday | null
  limits: UsageLimits | null
  // Codex: how long its long window ("weekly") really is, as its log says.
  codexWindowMinutes?: number | null
  // Codex: how long its short window ("session") is, when its log says.
  codexSessionMinutes?: number | null
}

interface UsageState {
  today: UsageToday | null
  limits: UsageLimits | null
  // Per-account breakdown, in display order: Claude accounts, then Codex.
  accounts: AccountUsage[]
  // Settles once `accounts` holds the new figures.
  refresh: () => Promise<void>
  // A usage consumer (status widget / pinned view) mounted / unmounted; poll
  // only while at least one is mounted, and never while the window is hidden.
  acquire: () => void
  release: () => void
}

let interval: ReturnType<typeof setInterval> | null = null
let consumers = 0

// Shared usage data so the status-bar widget and the pinned sidebar view read
// one source (single fetch loop).
export const useUsage = create<UsageState>((set, get) => ({
  today: null,
  limits: null,
  accounts: [],
  refresh: () => {
    const st = getSettings()
    // Every Claude account is read with ITS OWN config dir, so one account's
    // tokens never land in another's total. With no profiles there is a single
    // default login and no dir to pass.
    const claudeAccounts = dedupeByDir(
      st.claudeProfiles.length
        ? st.claudeProfiles.map((p) => ({ id: p.id, label: p.label, dir: p.dir ?? undefined }))
        : [{ id: 'claude', label: '', dir: undefined }]
    )

    return Promise.all(
      claudeAccounts.map(async (a) => {
        const [today, limits] = await Promise.all([
          window.api.usage.today(a.dir).catch(() => null),
          window.api.usage.limits(a.dir).catch(() => null)
        ])
        return { id: a.id, cli: 'claude' as const, label: a.label, today, limits }
      })
    ).then(async (claude) => {
      // The legacy single-account fields stay in sync with the ACTIVE account, so
      // the compact status-bar readout keeps working unchanged.
      const activeId = st.claudeProfileId ?? claude[0]?.id
      const active = claude.find((c) => c.id === activeId) ?? claude[0]
      if (active) set({ today: active.today, limits: active.limits })

      const cx = await window.api.usage.codex().catch(() => null)
      setCodexModels(cx?.models)
      const accounts: AccountUsage[] = [...claude]
      if (cx?.installed)
        accounts.push({
          id: 'codex',
          cli: 'codex',
          label: '',
          today: { totalCost: 0, totalTokens: cx.totalTokens, cacheRead: cx.cachedTokens ?? 0, perModel: [] },
          limits: { session: cx.session, weekly: cx.weekly },
          codexWindowMinutes: cx.weeklyWindowMinutes,
          codexSessionMinutes: cx.sessionWindowMinutes ?? null
        })
      set({ accounts })
    })
  },
  acquire: () => {
    consumers++
    // Refresh on EVERY mount, not just the first. The status-bar widget mounts
    // before settings finish loading, so its fetch can predate the account list;
    // the pinned view mounting later must not inherit that stale answer.
    get().refresh()
    if (interval) return
    interval = setInterval(() => {
      // Skip while backgrounded — no point walking session logs for a hidden app.
      if (!isPageHidden()) get().refresh()
    }, 60000)
  },
  release: () => {
    consumers = Math.max(0, consumers - 1)
    if (consumers === 0 && interval) {
      clearInterval(interval)
      interval = null
    }
  }
}))

// Rebuild the per-account list whenever the set of accounts changes. This also
// covers startup: settings load asynchronously, so the first refresh (fired when
// the widget mounts) can run before the profiles exist and would otherwise show a
// single account until the 60s poll came round.
let lastAccountKey = ''
useSettings.subscribe((s) => {
  const key = s.settings.claudeProfiles.map((p) => `${p.id}:${p.dir ?? ''}`).join(',')
  if (key === lastAccountKey) return
  // Don't record the key unless we actually refetch, or the one change that
  // matters (settings finishing their load) would be swallowed when no consumer
  // is mounted yet.
  if (consumers === 0) return
  lastAccountKey = key
  useUsage.getState().refresh()
})

export function fmtTokens(n: number): string {
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`
  if (n >= 1e3) return `${Math.round(n / 1e3)}k`
  return String(n)
}
export function resetIn(iso: string | null): string {
  if (!iso) return ''
  const ms = new Date(iso).getTime() - Date.now()
  if (Number.isNaN(ms) || ms <= 0) return ''
  const ko = getSettings().language === 'ko'
  const u = ko ? { d: '일', h: '시간', m: '분', sep: ' ' } : { d: 'd', h: 'h', m: 'm', sep: ' ' }
  // Whole minutes first, so 2h 59.6m reads "3h 0m" and never "2h 60m".
  const mins = Math.max(1, Math.round(ms / 60000))
  const h = Math.floor(mins / 60)
  if (h >= 24) return `${Math.round(h / 24)}${u.d}`
  if (h >= 1) return `${h}${u.h}${u.sep}${mins % 60}${u.m}`
  return `${mins}${u.m}`
}
export function remaining(l: PlanLimit): number {
  return Math.max(0, Math.round(100 - l.usedPct))
}
// Used % (what the header widget shows — usage, not remaining).
export function used(l: PlanLimit): number {
  return Math.min(100, Math.max(0, Math.round(l.usedPct)))
}
// Which account's numbers belong to a given workspace: its own pinned profile
// first, then the global default, then the single implicit login. Shared by the
// header strip and the sidebar accordion so the two can never disagree about
// whose usage they are showing — they read the same rule, not two copies of it.
export function pickAccount(
  accounts: AccountUsage[],
  opts: { byWorkspace: Record<string, string>; globalId?: string | null; workspace?: string | null }
): AccountUsage | null {
  if (!accounts.length) return null
  const wanted = (opts.workspace && opts.byWorkspace[opts.workspace]) || opts.globalId || 'claude'
  return (
    accounts.find((a) => a.id === wanted) ??
    accounts.find((a) => a.cli === 'claude') ??
    accounts[0] ??
    null
  )
}

// An account with something to show: a plan window, or tokens spent today.
export function hasUsage(a: AccountUsage | null | undefined): boolean {
  return !!a && (!!a.limits?.session || !!a.limits?.weekly || (a.today?.totalTokens ?? 0) > 0)
}

// The agents the status bar reads out, in order: the Claude account this
// workspace runs as, then Codex. They are separate budgets, so one never
// stands in for the other; an agent with nothing to show is left out.
export function glanceAccounts(
  accounts: AccountUsage[],
  opts: { byWorkspace: Record<string, string>; globalId?: string | null; workspace?: string | null }
): AccountUsage[] {
  const claude = pickAccount(
    accounts.filter((a) => a.cli === 'claude'),
    opts
  )
  const codex = accounts.find((a) => a.cli === 'codex') ?? null
  return [claude, codex].filter((a): a is AccountUsage => hasUsage(a))
}

// Codex's long window in days when it is not a week (0 otherwise): the label
// "weekly" is only right for seven.
export function oddWindowDays(a: AccountUsage | null | undefined): number {
  if (a?.cli !== 'codex') return 0
  const days = Math.round((a.codexWindowMinutes ?? 0) / 1440)
  return days && days !== 7 ? days : 0
}

// How long an account's short window runs, in hours: five for Claude, and
// for Codex whatever its log says (five when it does not).
export function sessionHours(a: AccountUsage | null | undefined): number {
  const m = a?.cli === 'codex' ? (a.codexSessionMinutes ?? 0) : 0
  return m > 0 ? Math.max(1, Math.round(m / 60)) : 5
}

// The window an at-a-glance bar should show: the tightest one the account
// reports. A weekly figure with the 5-hour session already exhausted would be
// reassuring and wrong.
export function tightestLimit(a: AccountUsage | null): PlanLimit | null {
  if (!a?.limits) return null
  const { session, weekly } = a.limits
  if (session && weekly) return used(session) >= used(weekly) ? session : weekly
  return session ?? weekly ?? null
}

// How loud a window is, from what is LEFT of it: under 20% it is about to stop
// you, under 50% it is worth a look, otherwise it is fine. The status bar and
// the folded rows only colour the first two, so a healthy budget stays quiet.
export type UsageTone = 'ok' | 'warn' | 'danger'
export function toneOf(l: PlanLimit): UsageTone {
  const left = remaining(l)
  return left < 20 ? 'danger' : left < 50 ? 'warn' : 'ok'
}

// Remaining-based color: <20% danger, <50% warning, else accent.
export function remainingColor(pct: number): string {
  if (pct < 20) return 'var(--danger)'
  if (pct < 50) return 'var(--warning)'
  return 'var(--accent)'
}
// Usage-based color: high usage = danger. (mirror of remainingColor)
export function usedColor(usedPct: number): string {
  return remainingColor(100 - usedPct)
}

// Two profiles pointing at the SAME config dir are one account's logs read
// twice: the usage readout doubles, and anything counting from it (the pet)
// eats every token twice. A profile with no dir of its own means the default
// login, so they collapse together too.
export function dedupeByDir<T extends { dir?: string }>(accounts: T[]): T[] {
  const seen = new Set<string>()
  const out: T[] = []
  for (const a of accounts) {
    const key = (a.dir ?? '').replace(/\/+$/, '').trim() || '<default>'
    if (seen.has(key)) continue
    seen.add(key)
    out.push(a)
  }
  return out
}
