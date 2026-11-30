import { describe, expect, it } from 'vitest'
import { groupWorkspaces } from './worktreeGroups'

const id = (w: string): string => w

describe('groupWorkspaces', () => {
  it('groups linked worktrees under their main checkout, in first-seen order', () => {
    const mainOf = {
      '/r/app': '/r/app',
      '/r/app-feat': '/r/app',
      '/r/other': '/r/other'
    }
    const groups = groupWorkspaces(['/r/app', '/r/other', '/r/app-feat'], mainOf, id)
    expect(groups.map((g) => g.key)).toEqual(['/r/app', '/r/other'])
    expect(groups[0].members).toEqual(['/r/app', '/r/app-feat'])
    expect(groups[0].label).toBe('app')
  })

  it('keeps a non-repo or unloaded workspace standalone', () => {
    const groups = groupWorkspaces(['/notes', '/r/a'], { '/r/a': '/r/a', '/notes': null }, id)
    expect(groups).toHaveLength(2)
    expect(groups[0].members).toEqual(['/notes'])
    expect(groups[0].label).toBe('notes')
  })

  it('uses the instance id, not the path, so two instances of one folder stay separate when not repos', () => {
    const wid = '/x\u00011'
    const groups = groupWorkspaces([wid, '/x\u00012'], {}, (w) => w.split('\u0001')[0])
    expect(groups).toHaveLength(2)
  })
})
