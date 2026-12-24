import { afterEach, expect, it, vi } from 'vitest'
import { claimDue, due, reminderTime, scheduleTool, updateReminder, useReminders, startReminders } from './reminders'

const now = Date.parse('2026-12-24T09:00:00+09:00')
function setup(): void {
  const db = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (k: string) => db.get(k), setItem: (k: string, v: string) => db.set(k, v) })
  vi.useFakeTimers()
  vi.setSystemTime(now)
}
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  useReminders.setState({ items: [], error: false })
})

it('supports local time, explicit offsets, relative delays and undated TODOs', () => {
  expect(reminderTime({}, now)).toBeNull()
  expect(reminderTime({ at: '2026-12-25T10:30' }, now)).toBe(+new Date(2026, 11, 25, 10, 30))
  expect(reminderTime({ at: '2026-12-24T09:30:00+09:00' }, now)).toBe(now + 1800000)
  expect(reminderTime({ afterMinutes: 30 }, now)).toBe(now + 1800000)
})

it('rejects invalid or ambiguous times rather than silently scheduling the wrong date', () => {
  for (const args of [{ afterMinutes: 0 }, { afterMinutes: Infinity }, { at: '2026-12-23T14:30Z' }, { at: '2027-02-29T12:00' },
    { at: 'later' }, { at: '2027-12-25T11:00', afterMinutes: 1 }]) expect(() => reminderTime(args, now)).toThrow()
})

it('lists saved items in order and suppresses completed reminders', async () => {
  setup()
  await scheduleTool('riven_schedule_add', { title: 'TODO' })
  await scheduleTool('riven_schedule_add', { title: 'Review', afterMinutes: 5 })
  await scheduleTool('riven_schedule_add', { title: 'Review', afterMinutes: 5 })
  const list = async (includeDone = false) => JSON.parse(await scheduleTool('riven_schedule_list', { includeDone })).items
  const items = await list()
  expect(items.map((r: {title: string}) => r.title)).toEqual(['Review', 'TODO'])
  await updateReminder(items[0].id, 'toggle')
  expect(await list()).toHaveLength(1)
  expect(await list(true)).toHaveLength(2)
  expect(claimDue(useReminders.getState().items, now + 600000)).toHaveLength(0)
})

it('catches up once on restart, snoozes and cancels the next timer on removal', async () => {
  setup()
  vi.stubGlobal('window', { setTimeout, clearTimeout, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    api: { onSystemResumed: () => () => {} } })
  const notify = vi.fn()
  const { items: [item] } = JSON.parse(await scheduleTool('riven_schedule_add', { title: 'PR', afterMinutes: 1 }))
  vi.setSystemTime(now + 120000)
  const stop = startReminders(notify)
  await vi.advanceTimersByTimeAsync(0)
  expect(notify).toHaveBeenCalledTimes(1)
  expect(useReminders.getState().items.some(due)).toBe(true)
  stop()
  const stopAgain = startReminders(notify)
  await vi.advanceTimersByTimeAsync(0)
  expect(notify).toHaveBeenCalledTimes(1)
  await updateReminder(item.id, 'snooze')
  expect(useReminders.getState().items.some(due)).toBe(false)
  await vi.advanceTimersByTimeAsync(600000)
  expect(notify).toHaveBeenCalledTimes(2)
  await updateReminder(item.id, 'snooze')
  await updateReminder(item.id, 'remove')
  await vi.advanceTimersByTimeAsync(600000)
  expect(notify).toHaveBeenCalledTimes(2)
  stopAgain()
})
