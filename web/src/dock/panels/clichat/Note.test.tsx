import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { CliNote } from './Note'

// The level of a CLI note decides how loud it is. An error must be announced
// and a retry or update must read as a warning, not as plain information.
describe('CliNote', () => {
  it('draws an error as a destructive, announced alert', () => {
    const html = renderToStaticMarkup(<CliNote level="error">boom</CliNote>)
    expect(html).toContain('role="alert"')
    expect(html).toContain('var(--danger)')
    expect(html).toContain('boom')
  })

  it('draws a retry or an update as a warning', () => {
    for (const level of ['retry', 'update']) {
      const html = renderToStaticMarkup(<CliNote level={level}>x</CliNote>)
      expect(html).toContain('var(--warning)')
      expect(html).not.toContain('role="alert"')
    }
  })

  it('draws any other level as quiet information', () => {
    const html = renderToStaticMarkup(<CliNote level="info">x</CliNote>)
    expect(html).not.toContain('var(--warning)')
    expect(html).not.toContain('var(--danger)')
  })
})
