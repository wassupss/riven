import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import Markdown from './Markdown'

const render = (text: string, cliReply = true) =>
  renderToStaticMarkup(<Markdown text={text} cliReply={cliReply} />)

it('colors fenced code only on completed CLI replies', () => {
  const text = '**결과**\n\n~~~ts\nconst n = 3\n~~~'
  expect(render(text)).toContain('<strong>결과</strong>')
  expect(render(text)).toContain('<span class="tok-k">const</span>')
  expect(render(text, false)).not.toContain('tok-')
  expect(render('~~~text\nconst n = 3\n~~~')).not.toContain('tok-')
  expect(render('~~~ts\nconst n = ' + '1'.repeat(4001) + '\n~~~')).not.toContain('tok-')
})

it('preserves diff lines and escapes markup', () => {
  const html = render('~~~diff\n-old\n+<new>\n~~~')
  expect(html).toContain(
    '<span class="diff-remove">-old\n</span><span class="diff-add">+&lt;new&gt;\n</span>'
  )
})

it('adds code controls and a non-selectable gutter only to completed CLI fences', () => {
  const sample = '~~~ts\nlet n = 1\nn++\n~~~'
  expect(render(sample)).toContain('ui-code-gutter">1\n2</span>')
  expect(render(sample)).toContain('aria-pressed="false"')
  expect(render(sample, false)).not.toContain('ui-code-block')
  expect(render('Inline `test`')).not.toContain('ui-code-block')
  expect(render('~~~ts\n' + 'x\n'.repeat(510) + '~~~')).not.toContain('ui-code-gutter')
})
