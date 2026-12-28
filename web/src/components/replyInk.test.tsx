import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import Markdown from './Markdown'

it('colors exactly the visible UTF-16 range even before the run ends', () => {
  const marks = [{ start: 3, end: 7, bold: true, color: '#ff5678' }]
  const html = renderToStaticMarkup(<Markdown cliReply text="😀 결과" marks={marks} />)
  expect(html).toMatch(/😀 <strong[^>]*#ff5678[^>]*>결과<\/strong>/)
})

it('keeps Markdown structure, code controls and escaping during handoff', () => {
  const text = '**결과**\n\n|a|b|\n|---|---|\n|1|2|\n\n```js\nconst a = 1\n```'
  const marks = [{ start: 0, end: 2, bold: true, color: 'ansi3' }]
  const html = renderToStaticMarkup(<Markdown cliReply text={text} marks={marks} />)
  expect(html).toContain('<table>')
  expect(html).toContain('ui-code-block')
  expect(html).toBe(renderToStaticMarkup(<Markdown cliReply text={text} />))
  const unsafe = renderToStaticMarkup(<Markdown cliReply text="안전" marks={[{ ...marks[0], color: 'red;position:fixed' }]} />)
  expect(unsafe).not.toContain('position')
})
