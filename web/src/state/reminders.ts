import { create } from 'zustand'

export interface Reminder {
  id: string
  title: string
  at: number | null
  notified: boolean
  done: boolean
}

const key = 'riven.float.reminders.v1'
export const useReminders = create<{ items: Reminder[]; error: boolean }>(() => ({ items: [], error: false }))
export const due = (r: Reminder): boolean => r.notified && !r.done
const pending = (r: Reminder): boolean => !r.done && !r.notified && r.at !== null
const sorted = (items: Reminder[]): Reminder[] => items.sort((a, b) =>
  Number(a.done) - Number(b.done) || (a.at ?? Infinity) - (b.at ?? Infinity))

export function reminderTime(args: Record<string, unknown>, now: number): number | null {
  const { at, afterMinutes } = args
  if (at === undefined && afterMinutes === undefined) return null
  let time: number
  if (afterMinutes !== undefined) {
    if (at !== undefined || typeof afterMinutes !== 'number' || !(afterMinutes > 0)) throw Error('Specify either at or positive afterMinutes')
    time = now + Math.round(afterMinutes * 60000)
  } else {
    if (typeof at !== 'string' || !/^\d{4}-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,3})?)?(Z|[+-]\d\d:\d\d)?$/.test(at))
      throw Error('Expected ISO 8601 date and time')
    time = Date.parse(at)
    const date = new Date(at.slice(0, 10))
    if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== at.slice(0, 10)) throw Error('Invalid date')
  }
  if (!(time > now) || !Number.isFinite(+new Date(time))) throw Error('Expected a future time')
  return time
}

// Serialize changes across Riven windows. Only the first window to claim
// a deadline posts the OS notification. Every window gets the same inbox.
async function edit<T>(fn: (items: Reminder[]) => T): Promise<T> {
  const run = (): T => {
    const raw = localStorage.getItem(key)
    const items: Reminder[] = JSON.parse(raw ?? '[]')
    const result = fn(items)
    const next = JSON.stringify(sorted(items))
    if (next !== (raw ?? '[]')) localStorage.setItem(key, next)
    useReminders.setState({ items, error: false })
    return result
  }
  return globalThis.navigator?.locks ? navigator.locks.request(key, run) : run()
}

export function addReminder(args: Record<string, unknown>): Promise<Reminder> {
  return edit((items) => {
    const title = typeof args.title === 'string' ? args.title.trim() : ''
    if (!title || title.length > 500) throw Error('Expected a title of 1–500 characters')
    const at = reminderTime(args, Date.now())
    const existing = items.find((r) => !r.done && r.title === title && r.at === at)
    if (existing) return existing
    const item = { id: crypto.randomUUID(), title, at, done: false, notified: false }
    items.push(item)
    return item
  })
}

export function updateReminder(id: string, action: 'toggle' | 'snooze' | 'remove'): Promise<void> {
  return edit((items) => {
    const i = items.findIndex((r) => r.id === id)
    if (i < 0) return
    const item = items[i]
    if (action === 'remove') items.splice(i, 1)
    else if (action === 'toggle') item.done = !item.done
    else Object.assign(item, { at: Date.now() + 600000, notified: false, done: false })
  })
}

export async function scheduleTool(tool: string, args: Record<string, unknown>): Promise<string> {
  const items = tool === 'riven_schedule_add' ? [await addReminder(args)] :
    await edit((all) => all.filter((r) => args.includeDone === true || !r.done))
  return JSON.stringify({
    now: new Date().toISOString(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    items: items.map(({ id, title, at, done }) => ({ id, title, at: at === null ? null : new Date(at).toISOString(), done }))
  })
}

export function claimDue(items: Reminder[], now: number): Reminder[] {
  const ready = items.filter((r) => pending(r) && r.at! <= now)
  for (const item of ready) item.notified = true
  return ready
}

// One timer for the nearest deadline. Recheck on resume and startup for
// deadlines missed while asleep or quit. No background CLI or polling.
export function startReminders(notify: (items: Reminder[]) => void): () => void {
  let timer: number | undefined
  let live = true
  const check = (): void => {
    void edit((items) => live ? claimDue(items, Date.now()) : []).then((ready) => {
      if (ready.length) notify(ready)
    }).catch(() => useReminders.setState({ error: true }))
  }
  const off = useReminders.subscribe(({ items, error }) => {
    window.clearTimeout(timer)
    const next = items.find(pending)
    if (next && !error) timer = window.setTimeout(check, Math.min(2147483647, Math.max(0, next.at! - Date.now())))
  })
  const sync = (e: StorageEvent): void => { if (e.key === key) check() }
  window.addEventListener('storage', sync)
  window.addEventListener('focus', check)
  const resume = window.api.onSystemResumed(check)
  check()
  return () => {
    live = false
    off()
    resume()
    window.clearTimeout(timer)
    window.removeEventListener('storage', sync)
    window.removeEventListener('focus', check)
  }
}
