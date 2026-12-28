export interface FloatRect { left: number; top: number; width: number; height: number }
export const edges = ['n', 'e', 's', 'w', 'ne', 'se', 'sw', 'nw'] as const
export type FloatHandle = typeof edges[number] | 'move'

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

export function floatBounds(width: number, height: number): FloatRect {
  // Keep the title bar and the status bar reachable.
  return { left: 12, top: 44, width: Math.max(1, width - 24), height: Math.max(1, height - 80) }
}

export function fitFloat(bounds: FloatRect, rect?: FloatRect): FloatRect {
  const width = clamp(rect?.width ?? 480, 380, bounds.width)
  const height = clamp(rect?.height ?? 440, 320, bounds.height)
  const x = bounds.left + bounds.width - width
  const y = bounds.top + bounds.height - height
  return { left: clamp(rect?.left ?? x, bounds.left, x), top: clamp(rect?.top ?? y, bounds.top, y), width, height }
}

export function dragFloat(bounds: FloatRect, start: FloatRect, handle: FloatHandle, dx: number, dy: number): FloatRect {
  if (handle === 'move') return fitFloat(bounds, { ...start, left: start.left + dx, top: start.top + dy })
  let { left, top, width, height } = fitFloat(bounds, start)
  const right = left + width
  const bottom = top + height
  if (handle.includes('w')) {
    width = clamp(width - dx, 380, right - bounds.left)
    left = right - width
  }
  if (handle.includes('n')) {
    height = clamp(height - dy, 320, bottom - bounds.top)
    top = bottom - height
  }
  if (handle.includes('e')) width = clamp(width + dx, 380, bounds.left + bounds.width - left)
  if (handle.includes('s')) height = clamp(height + dy, 320, bounds.top + bounds.height - top)
  return { left, top, width, height }
}
