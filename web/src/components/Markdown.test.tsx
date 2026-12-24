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
