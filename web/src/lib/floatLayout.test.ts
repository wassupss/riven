import { describe, expect, it } from 'vitest'
import { dragFloat, edges, fitFloat, floatBounds } from './floatLayout'

describe('Riven Float', () => {
  const bounds = floatBounds(1280, 800)
  const start = { left: 210, top: 120, width: 520, height: 460 }

  it('starts above the status bar and grows into the workspace from the top left', () => {
    const initial = fitFloat(bounds)
    expect(initial).toEqual({ left: 788, top: 324, width: 480, height: 440 })
    expect(dragFloat(bounds, initial, 'nw', -180, -120)).toEqual({ left: 608, top: 204, width: 660, height: 560 })
  })

  it.each(edges)('resizes %s within the app without moving the opposite edge', (edge) => {
    for (const d of [-5000, -30, 25, 5000]) {
      const rect = dragFloat(bounds, start, edge, d, d)
      expect(fitFloat(bounds, rect)).toEqual(rect)
      expect(rect.width).toBeGreaterThanOrEqual(380)
      expect(rect.height).toBeGreaterThanOrEqual(320)
      if (edge.includes('w')) expect(rect.left + rect.width).toBe(start.left + start.width)
      else expect(rect.left).toBe(start.left)
      if (edge.includes('n')) expect(rect.top + rect.height).toBe(start.top + start.height)
      else expect(rect.top).toBe(start.top)
    }
  })

  it('keeps saved geometry reachable after moving to a smaller display', () => {
    const small = floatBounds(360, 320)
    expect(fitFloat(small, start)).toEqual(small)
    expect(dragFloat(bounds, start, 'move', 5000, -5000)).toEqual({ ...start, left: 748, top: 44 })
    expect(fitFloat(bounds, start)).toEqual(start)
  })
})
