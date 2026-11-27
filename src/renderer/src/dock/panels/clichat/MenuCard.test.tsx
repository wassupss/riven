import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MenuCard } from './Cards'

// The TUI menu card, on the shared Card and Button. The accent marks only the
// option the TUI has selected; the other options stay neutral.
const menu = {
  title: 'Pick one',
  options: [{ label: 'Yes' }, { label: 'No' }],
  selected: 1
} as never

// The markup of the <button> whose text is `label`, from its opening tag to the label.
function buttonFor(html: string, label: string): string {
  const at = html.indexOf(label)
  return html.slice(html.lastIndexOf('<button', at), at)
}

describe('MenuCard', () => {
  const html = renderToStaticMarkup(
    <MenuCard chatKey="k" menu={menu} plan={null} onTerminal={() => {}} />
  )

  it('uses no legacy card or option classes', () => {
    expect(html).not.toMatch(/ask-inline|chat-card|ui-btn|btn-small/)
  })

  it('accents only the selected option', () => {
    expect(buttonFor(html, '2. No')).toContain('border-[var(--accent-border)]')
    expect(buttonFor(html, '1. Yes')).not.toContain('border-[var(--accent-border)]')
  })
})
