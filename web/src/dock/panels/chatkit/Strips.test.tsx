import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { QueueStrip } from './Strips'

const noop = () => {}
function queue(...messages: string[]) {
  const items = messages.map((text, i) => ({ id: String(i), text, images: text ? 0 : 1 }))
  return renderToStaticMarkup(<QueueStrip items={items} onEdit={noop} onDrop={noop} onSendNow={noop} />)
}

it('leaves no space when empty and exposes all three actions for one message', () => {
  expect(queue()).toBe('')
  const html = queue('첫 요청')
  expect(html).toContain('첫 요청')
  expect(html.match(/<button /g)).toHaveLength(3)
  expect(html).not.toContain('aria-expanded')
  expect(queue('')).toMatch(/이미지 1장|1 image/)
})

it('shows only the next message until the queue is expanded', () => {
  const html = queue('first message', 'second message', 'third message')
  expect(html).toContain('aria-expanded="false"')
  expect(html).toContain('first message')
  expect(html).not.toContain('second message')
  expect(html).not.toContain('third message')
})
