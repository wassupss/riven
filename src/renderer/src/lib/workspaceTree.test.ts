import { describe, expect, it } from 'vitest'
import { derivedParents, flattenTree } from './workspaceTree'

const id = (w: string): string => w
const mainOf = { '/r/app': '/r/app', '/r/app-a': '/r/app', '/r/app-b': '/r/app', '/r/other': '/r/other', '/notes': null }

describe('derivedParents', () => {
  it('puts each worktree under the open main checkout of its repo', () => {
    const open = ['/r/app-a', '/r/app', '/r/app-b', '/r/other']
    expect(derivedParents(open, mainOf, id)).toEqual({ '/r/app-a': '/r/app', '/r/app-b': '/r/app' })
  })
  it('leaves worktrees top-level when their main checkout is not open', () => {
    expect(derivedParents(['/r/app-a', '/r/other'], mainOf, id)).toEqual({})
  })
  it('never parents a main checkout or a non-repo', () => {
    expect(derivedParents(['/r/app', '/notes'], mainOf, id)).toEqual({})
  })
  it('uses the workspace whose folder is the main checkout, even with duplicate instances', () => {
    // Two instances of the main checkout: the first one open is the parent.
    const open = ['/r/app', '/r/app-a', '/r/app']
    expect(derivedParents(open, mainOf, id)).toEqual({ '/r/app-a': '/r/app' })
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
