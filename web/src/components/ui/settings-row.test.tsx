import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { SettingsDesc, SettingsNote, SettingsRow } from './settings-row'

// The id a labelling attribute points at, read from the rendered markup.
function attr(html: string, name: string): string | null {
  const m = new RegExp(`${name}="([^"]+)"`).exec(html)
  return m ? m[1] : null
}

describe('SettingsRow', () => {
  it('names its group by the title and describes it by the description', () => {
    const html = renderToStaticMarkup(
      <SettingsRow title="Font size" desc="In points">
        <button>12</button>
      </SettingsRow>
    )
    const labelledBy = attr(html, 'aria-labelledby')
    const describedBy = attr(html, 'aria-describedby')
    expect(html).toContain('role="group"')
    expect(labelledBy).not.toBeNull()
    expect(describedBy).not.toBeNull()
    // The references must point at the title and the description themselves.
    expect(html).toMatch(new RegExp(`id="${labelledBy}"[^>]*>Font size<`))
    expect(html).toMatch(new RegExp(`id="${describedBy}"[^>]*>In points<`))
    expect(html).toContain('<button>12</button>')
  })

  it('omits aria-describedby when there is no description', () => {
    const html = renderToStaticMarkup(<SettingsRow title="Enabled" />)
    expect(html).not.toContain('aria-describedby')
    expect(html).toContain('aria-labelledby')
  })

  it('renders a control-only row without an info column or a group name', () => {
    const html = renderToStaticMarkup(
      <SettingsRow>
        <button>Add</button>
      </SettingsRow>
    )
    expect(html).not.toContain('role="group"')
    expect(html).not.toContain('aria-labelledby')
    expect(html).toContain('<button>Add</button>')
  })

  it('treats a false description (a conditional line) as none', () => {
    const html = renderToStaticMarkup(<SettingsRow title="Profile" desc={false} />)
    expect(html).not.toContain('aria-describedby')
  })

  it('makes the title a label for the control when htmlFor is given', () => {
    const html = renderToStaticMarkup(
      <SettingsRow title="Search engine" htmlFor="engine">
        <input id="engine" />
      </SettingsRow>
    )
    expect(html).toContain('<label')
    expect(html).toContain('for="engine"')
    expect(html).toContain('>Search engine</label>')
  })

  it('keeps the hairline between rows and drops it after the last one', () => {
    const html = renderToStaticMarkup(<SettingsRow title="A" />)
    expect(html).toContain('border-b')
    expect(html).toContain('border-[var(--hairline)]')
    expect(html).toContain('last:border-b-0')
  })

  it('merges a caller className last so a row can add one class', () => {
    const html = renderToStaticMarkup(<SettingsRow title="A" className="pm-item off" />)
    expect(html).toContain('pm-item off')
    expect(html).toContain('border-[var(--hairline)]')
  })

  it('uses only token colours, never a hard-coded one', () => {
    const html = renderToStaticMarkup(<SettingsRow title="A" desc="B" />)
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(html).not.toMatch(/rgb\(/)
  })
})

describe('SettingsDesc and SettingsNote', () => {
  it('use the dim foreground token and not opacity for secondary text', () => {
    for (const html of [
      renderToStaticMarkup(<SettingsDesc>x</SettingsDesc>),
      renderToStaticMarkup(<SettingsNote>x</SettingsNote>)
    ]) {
      expect(html).toContain('text-[var(--fg-dim)]')
      expect(html).not.toContain('opacity')
    }
  })

  it('keeps a caller class, such as an error tint, on the note', () => {
    const html = renderToStaticMarkup(<SettingsNote className="mcp-error">boom</SettingsNote>)
    expect(html).toContain('mcp-error')
    expect(html).toContain('>boom<')
  })
})
