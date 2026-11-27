import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { Dialog, DialogFooter, DialogHeader, dismissOnEscape, dismissOnOverlay } from './dialog'

describe('Dialog markup', () => {
  it('renders nothing while closed, so no overlay is left behind', () => {
    const html = renderToStaticMarkup(<Dialog open={false} />)
    expect(html).toBe('')
  })

  it('styles the header and footer with riven tokens only', () => {
    // Title and Description need Radix's Dialog context; they are checked on a real
    // open dialog, not here.
    const html = renderToStaticMarkup(
      <>
        <DialogHeader />
        <DialogFooter />
      </>
    )
    expect(html).toContain('border-[var(--hairline)]')
    expect(html).not.toMatch(/#[0-9a-f]{3,6}\b|rgb\(|opacity-|bg-gradient|from-/i)
  })
})

describe('dismissal', () => {
  it('closes on Escape only when dismissible, and ignores other keys', () => {
    const close = vi.fn()
    expect(dismissOnEscape('Escape', true, close)).toBe(true)
    expect(close).toHaveBeenCalledTimes(1)

    const blocked = vi.fn()
    expect(dismissOnEscape('Escape', false, blocked)).toBe(false)
    expect(blocked).not.toHaveBeenCalled()

    const other = vi.fn()
    expect(dismissOnEscape('Enter', true, other)).toBe(false)
    expect(other).not.toHaveBeenCalled()
  })

  it('closes on an overlay press only when dismissible', () => {
    const close = vi.fn()
    expect(dismissOnOverlay(true, close)).toBe(true)
    expect(close).toHaveBeenCalledTimes(1)

    const blocked = vi.fn()
    expect(dismissOnOverlay(false, blocked)).toBe(false)
    expect(blocked).not.toHaveBeenCalled()
  })
})
