import { expect, it, vi } from 'vitest'

it('shares the schedule across agent callers with no workspace open', async () => {
  const db = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (k: string) => db.get(k), setItem: (k: string, v: string) => db.set(k, v) })
  try {
    vi.stubGlobal('window', { addEventListener: vi.fn(), api: {} })
    const { __devDispatch } = await import('./mcpTools')
    const { setPaneState, loadPaneState, useSession } = await import('./session')
    const key = 'chat-assistant-global-codex'
    setPaneState('/float', key, { session: 'resume-1' })
    expect(loadPaneState('/float', key).session).toBe('resume-1')
    expect(useSession.getState().sessions).toEqual({})
    const result = JSON.parse(await __devDispatch('riven_schedule_add', { title: 'Review PR', afterMinutes: 10 },
      { key: 'chat-assistant-global-codex', cwd: null }))
    const list = JSON.parse(await __devDispatch('riven_schedule_list', {}, { key: 'term-2', cwd: '/elsewhere' }))
    expect(result.items[0].title).toBe('Review PR')
    expect(list.items).toEqual(result.items)
  } finally { vi.unstubAllGlobals() }
})
