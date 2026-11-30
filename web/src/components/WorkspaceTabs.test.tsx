import { beforeAll, describe, expect, it, vi } from 'vitest'

// WorkspaceTabs pulls in the session store, which listens on window at load. The
// card surface is pure, so the module is loaded with a window stub.
let cardSurface: (state: { active: boolean; dragging: boolean; dropTarget: boolean }) => string
beforeAll(async () => {
  vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {} })
  ;({ cardSurface } = await import('./WorkspaceTabs'))
})

// The sidebar card's surface. The active card wins over a drop mark, and a
// dragged card dims; hover applies only to the rest.
describe('cardSurface', () => {
  const idle = { active: false, dragging: false, dropTarget: false }

  it('gives an idle card a transparent border and a hover fill', () => {
    const c = cardSurface(idle)
    expect(c).toContain('border-transparent')
    expect(c).toContain('hover:bg-[var(--hover)]')
    expect(c).not.toContain('opacity-40')
  })

  it('marks the active card with the accent wash, its accent edge and the lift shadow only', () => {
    const c = cardSurface({ ...idle, active: true })
    expect(c).toContain('border-[var(--accent-border)]')
    expect(c).toContain('bg-[var(--accent-muted)]')
    expect(c).toContain('[box-shadow:var(--lift)]')
    expect(c).not.toContain('border-transparent')
    expect(c).not.toContain('hover:bg-')
  })

  it('shows the drop mark on a card that is not active', () => {
    expect(cardSurface({ ...idle, dropTarget: true })).toContain('border-t-[var(--accent)]')
  })

  it('does not show the drop mark on the active card', () => {
    const c = cardSurface({ ...idle, active: true, dropTarget: true })
    expect(c).not.toContain('border-t-[var(--accent)]')
    expect(c).not.toContain('inset_0_2px_0_-1px')
  })

  it('dims a dragged card', () => {
    expect(cardSurface({ ...idle, dragging: true })).toContain('opacity-40')
  })

  it('uses riven tokens only, with no legacy class or colour literal', () => {
    for (const s of [idle, { active: true, dragging: true, dropTarget: true }]) {
      const c = cardSurface(s)
      expect(c).not.toMatch(/ws-card|#[0-9a-f]{3,6}\b|rgb\(/i)
    }
  })
})
