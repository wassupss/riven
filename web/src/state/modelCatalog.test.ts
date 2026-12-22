import { afterEach, expect, it, vi } from 'vitest'
import { claudeCatalog, ensureClaudeCatalog, invalidateClaudeCatalog, refreshClaudeCatalogs } from './modelCatalog'

afterEach(() => vi.unstubAllGlobals())

it('shares reads, invalidates lazily on close and refreshes only active profiles on update', async () => {
  const old = [{ value: 'opus', resolvedModel: 'claude-opus-5-5', displayName: 'Opus' }]
  const next = [{ ...old[0], resolvedModel: 'claude-opus-5-6' }]
  const claude = vi.fn().mockResolvedValue(old)
  vi.stubGlobal('window', { api: { models: { claude } } })
  for (let i = 0; i < 20; i++) ensureClaudeCatalog('primary')
  ensureClaudeCatalog('other')
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(claude).toHaveBeenCalledTimes(2)
  for (let i = 0; i < 20; i++) expect(claudeCatalog('primary')).toEqual(old)
  invalidateClaudeCatalog('primary')
  invalidateClaudeCatalog('primary')
  expect(claude).toHaveBeenCalledTimes(2)
  ensureClaudeCatalog('primary')
  ensureClaudeCatalog('primary')
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(claude).toHaveBeenCalledTimes(3)
  claude.mockResolvedValue(next)
  refreshClaudeCatalogs(['primary', 'primary'])
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(claudeCatalog('primary')).toEqual(next)
  expect(claude).toHaveBeenCalledTimes(4)
  expect(claude).toHaveBeenLastCalledWith('primary')
})
