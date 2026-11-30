import { describe, expect, it } from 'vitest'
import { initialModel, reduce } from './cliChat'

// Streaming reply handoff: the live preview draws the reply out while its
// transcript copy lands. These cover batches that break that handoff.
const K = 'k'
const user = (key: string) => ({ key, kind: 'user', text: 'hi', images: 0 })
const text = (key: string, t: string) => ({ key, kind: 'text', text: t })
const tool = (key: string) => ({ key, kind: 'tool', name: 'Bash' })

function start(): ReturnType<typeof initialModel> {
  return reduce(initialModel(), { key: K, kind: 'items', reset: false, items: [user('u1')] } as never)
}

describe('preview handoff', () => {
  it('a reset that carries the reply keeps the preview and hides the copy (no duplicate)', () => {
    let m = reduce(start(), { key: K, kind: 'preview', text: 'Draft' } as never)
    m = reduce(m, { key: K, kind: 'items', reset: true, items: [user('u1'), text('t1', 'Draft')] } as never)
    expect(m.preview).toBe('Draft')
    expect(m.previewHides).toEqual(['t1'])
  })

  it('a batch of reply text followed by a tool keeps the preview until it is drawn out', () => {
    let m = reduce(start(), { key: K, kind: 'preview', text: 'Draft answer' } as never)
    m = reduce(m, { key: K, kind: 'items', reset: false, items: [text('t1', 'Draft answer'), tool('x1')] } as never)
    expect(m.preview).toBe('Draft answer')
    expect(m.previewHides).toEqual(['t1'])
    expect(m.items.map((i) => i.key)).toEqual(['u1', 't1', 'x1'])
  })

  it('a batch that starts with a tool still ends the preview (the streamed message is over)', () => {
    let m = reduce(start(), { key: K, kind: 'preview', text: 'Draft' } as never)
    m = reduce(m, { key: K, kind: 'items', reset: false, items: [tool('x1'), text('t2', 'next')] } as never)
    expect(m.preview).toBeNull()
    expect(m.previewHides).toEqual([])
  })

  it('a second message after a tool does not bring the earlier reply back into its preview', () => {
    let m = reduce(start(), { key: K, kind: 'preview', text: 'A' } as never)
    m = reduce(m, { key: K, kind: 'items', reset: false, items: [text('a1', 'A')] } as never)
    m = reduce(m, { key: K, kind: 'settle' } as never)
    m = reduce(m, { key: K, kind: 'items', reset: false, items: [tool('x1')] } as never)
    m = reduce(m, { key: K, kind: 'preview', text: 'B' } as never)
    m = reduce(m, { key: K, kind: 'items', reset: false, items: [text('b1', 'B')] } as never)
    expect(m.preview).toBe('B')
    expect(m.previewHides).toEqual(['b1'])
  })
})
