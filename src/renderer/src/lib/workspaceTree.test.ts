import { describe, expect, it } from 'vitest'
import { canAdopt, flattenTree } from './workspaceTree'

const id = (w: string): string => w
const mainOf = { '/r/app': '/r/app', '/r/app-a': '/r/app', '/r/app-b': '/r/app', '/r/other': '/r/other', '/notes': null }

describe('canAdopt', () => {
  const open = ['/r/app', '/r/app-a', '/r/app-b', '/r/other', '/notes']
  it('allows a same-repo open parent', () => {
    expect(canAdopt('/r/app-a', '/r/app', {}, open, mainOf, id)).toBe(true)
  })
  it('refuses another repo, a non-repo, self, and closed workspaces', () => {
    expect(canAdopt('/r/app-a', '/r/other', {}, open, mainOf, id)).toBe(false)
    expect(canAdopt('/r/app-a', '/notes', {}, open, mainOf, id)).toBe(false)
    expect(canAdopt('/notes', '/notes', {}, open, mainOf, id)).toBe(false)
    expect(canAdopt('/r/app-a', '/gone', {}, open, mainOf, id)).toBe(false)
  })
  it('refuses a link that would close a loop', () => {
    // app-a is already the parent of app-b; making app-b the parent of app-a loops.
    const parents = { '/r/app-b': '/r/app-a' }
    expect(canAdopt('/r/app-a', '/r/app-b', parents, open, mainOf, id)).toBe(false)
  })
})

describe('flattenTree', () => {
  const open = ['/r/app', '/r/other', '/r/app-a', '/r/app-b']
  it('places children right under their parent, in rail order', () => {
    const rows = flattenTree(open, { '/r/app-a': '/r/app', '/r/app-b': '/r/app' }, new Set())
    expect(rows.map((r) => [r.ws, r.depth])).toEqual([
      ['/r/app', 0],
      ['/r/app-a', 1],
      ['/r/app-b', 1],
      ['/r/other', 0]
    ])
    expect(rows[0].childCount).toBe(2)
  })
  it('hides a collapsed parent’s children but keeps the count', () => {
    const rows = flattenTree(open, { '/r/app-a': '/r/app' }, new Set(['/r/app']))
    expect(rows.map((r) => r.ws)).toEqual(['/r/app', '/r/other', '/r/app-b'])
    expect(rows[0].childCount).toBe(1)
  })
  it('treats a child whose parent is not open as a root', () => {
    const rows = flattenTree(['/r/app-a'], { '/r/app-a': '/r/app' }, new Set())
    expect(rows).toEqual([{ ws: '/r/app-a', depth: 0, childCount: 0 }])
  })
  it('does not loop on a stored cycle', () => {
    const rows = flattenTree(['/a', '/b'], { '/a': '/b', '/b': '/a' }, new Set())
    expect(rows.length).toBeLessThanOrEqual(2)
  })
})
