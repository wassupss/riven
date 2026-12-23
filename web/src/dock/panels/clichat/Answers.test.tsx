import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { Answers } from './Answers'

describe('Answers', () => {
  it('keeps multiple selections distinct, in question order, and renders the complete typed answer as text', () => {
    const long = '긴 답변 '.repeat(80)
    const html = renderToStaticMarkup(<Answers replies={[
      { question: '어느 환경에서 확인할까요?', answers: ['macOS', 'Windows'] },
      { question: '추가 요청이 있나요?', answers: [long + '<test>'] }
    ]} />)
    expect(html.replace(/<[^>]+>/g, '')).toBe('어느 환경에서 확인할까요?macOSWindows추가 요청이 있나요?' + long + '&lt;test&gt;')
    expect(html).not.toContain('truncate')
    expect(html).not.toContain('<button')
  })
})
