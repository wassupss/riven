import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { Reasoning, ReasoningContent, ReasoningTrigger } from './reasoning'

// The thinking block: a short header, closed by default, its text hidden until
// the person opens it.
describe('Reasoning', () => {
  const html = renderToStaticMarkup(
    <Reasoning>
      <ReasoningTrigger label="Thinking" />
      <ReasoningContent>secret chain</ReasoningContent>
    </Reasoning>
  )

  it('shows the header and starts closed', () => {
    expect(html).toContain('Thinking')
    expect(html).toContain('data-state="closed"')
  })

  it('does not render the text while closed', () => {
    expect(html).not.toContain('secret chain')
  })

  it('turns its chevron when open', () => {
    expect(html).toContain('group-data-[state=open]:rotate-90')
  })
})
