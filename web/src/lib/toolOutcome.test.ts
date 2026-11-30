import { describe, expect, it } from 'vitest'
import { toolOutcome } from './toolOutcome'

describe('toolOutcome', () => {
  it('a call with no result yet is running', () => {
    expect(toolOutcome(false, null)).toBe('running')
    expect(toolOutcome(true, { text: 'x', isError: false })).toBe('running')
  })

  it('a question the person dismissed is cancelled, not an error', () => {
    const r = { text: 'riven: the user cancelled this question.', isError: true }
    expect(toolOutcome(false, r)).toBe('cancelled')
  })

  it('a dismissal in the CLI\'s own dialog is cancelled, not an error', () => {
    const r = { text: "The user doesn't want to proceed with this tool use. The tool use was rejected", isError: true }
    expect(toolOutcome(false, r)).toBe('cancelled')
  })

  it('a permission the person refused is denied, not an error', () => {
    expect(toolOutcome(false, { text: 'The user denied this in riven.', isError: true })).toBe('denied')
  })

  it('a real failure is still an error, and a clean result is done', () => {
    expect(toolOutcome(false, { text: 'ENOENT: no such file', isError: true })).toBe('error')
    expect(toolOutcome(false, { text: 'ok', isError: false })).toBe('done')
  })
})
