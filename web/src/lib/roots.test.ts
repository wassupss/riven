import { describe, expect, it } from 'vitest'
import { activeRootOf, rootsOf, upgradeSession, withRoot, withoutRoot } from './roots'

const MAIN = '/repo'
const WT = '/repo/.claude/worktrees/a'

describe('roots of a workspace', () => {
  it('a workspace from before roots exists has exactly its own folder', () => {
    expect(rootsOf(MAIN, undefined)).toEqual([MAIN])
    expect(activeRootOf(MAIN, undefined, null)).toBe(MAIN)
  })

  it('extra roots follow the primary and are deduped', () => {
    expect(rootsOf(MAIN, [WT, WT, MAIN])).toEqual([MAIN, WT])
  })

  it('a stale active root falls back to the primary', () => {
    expect(activeRootOf(MAIN, [WT], WT)).toBe(WT)
    expect(activeRootOf(MAIN, [], WT)).toBe(MAIN)
  })

  it('adding the primary or a duplicate changes nothing; removing the primary is impossible', () => {
    expect(withRoot(MAIN, [WT], MAIN)).toEqual([WT])
    expect(withRoot(MAIN, [WT], WT)).toEqual([WT])
    expect(withRoot(MAIN, undefined, WT)).toEqual([WT])
    expect(withoutRoot([WT], WT)).toEqual([])
    expect(withoutRoot([WT], MAIN)).toEqual([WT])
  })
})

describe('session schema upgrade', () => {
  it('a schema-1 session gets explicit empty extra roots and no active root', () => {
    const up = upgradeSession({ openTabs: [] } as { openTabs: string[]; extraRoots?: string[]; activeRoot?: string | null }, undefined)
    expect(up.extraRoots).toEqual([])
    expect(up.activeRoot).toBeNull()
  })

  it('a schema-2 session is left as it is', () => {
    const s = { extraRoots: [WT], activeRoot: WT }
    expect(upgradeSession(s, 2)).toBe(s)
  })
})
