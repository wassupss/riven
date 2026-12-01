import { describe, expect, it } from 'vitest'
import { moveSelection } from './AskUserModal'

// The option list's arrow keys: they move the highlight and wrap at both ends.
describe('moveSelection', () => {
  it('moves down and up one row', () => {
    expect(moveSelection('ArrowDown', 0, 3)).toBe(1)
    expect(moveSelection('ArrowUp', 2, 3)).toBe(1)
  })

  it('wraps from the last row to the first, and back', () => {
    expect(moveSelection('ArrowDown', 2, 3)).toBe(0)
    expect(moveSelection('ArrowUp', 0, 3)).toBe(2)
  })

  it('leaves Enter and Escape to the caller', () => {
    expect(moveSelection('Enter', 0, 3)).toBeNull()
    expect(moveSelection('Escape', 0, 3)).toBeNull()
  })
})
