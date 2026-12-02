import { describe, expect, it } from 'vitest'
import { teamContext, CONTEXT_TASKS } from './teamContext'
import type { AgentGroup } from './agentGroups'

const member = (name: string, chatKey: string, parent: number | null) => ({ name, persona: null, model: 'default', parent, chatKey })
const team = (over: Partial<AgentGroup> = {}): AgentGroup => ({
  group: 'pay',
  members: [member('web', 'chat-a', null), member('api', 'chat-b', 0)],
  ...over
})
const folders: Record<string, string> = { 'chat-a': '/r/web', 'chat-b': '/r/api' }
const folderOf = (k: string): string | null => folders[k] ?? null

describe('teamContext', () => {
  it('tells a member who it is, who leads, and where everyone works', () => {
    const text = teamContext(team(), 'chat-b', folderOf)
    expect(text).toContain('You are "api", a member of the team "pay"')
    expect(text).toContain('You work in /r/api')
    expect(text).toContain('- web [chat-a], lead, works in /r/web')
    // Nobody is listed as their own teammate.
    expect(text).not.toContain('- api [chat-b]')
  })

  it('gives the lead the lead\'s part and names no folder where there is one root', () => {
    const text = teamContext(team(), 'chat-a', () => null)
    expect(text).toContain('the lead of the team')
    expect(text).toContain('As the lead:')
    expect(text).not.toContain('works in')
  })

  it('lists what is left, not what is done, and counts past the cap', () => {
    const tasks = Array.from({ length: CONTEXT_TASKS + 3 }, (_, i) => ({ id: String(i + 1), text: `t${i + 1}`, status: 'todo' as const, by: 'user', at: 0 }))
    tasks[0] = { ...tasks[0], status: 'done' as never }
    tasks[1] = { ...tasks[1], status: 'doing' as never, owner: 'chat-b' } as never
    const text = teamContext(team({ goal: 'ship it', tasks }), 'chat-a', folderOf)
    expect(text).toContain('Goal: ship it')
    expect(text).not.toContain('] t1\n')
    expect(text).toContain('- #2 [doing (api)] t2')
    expect(text).toContain('and 2 more')
  })

  it('is empty for a pane that is not on the team', () => {
    expect(teamContext(team(), 'chat-z', folderOf)).toBe('')
  })
})
