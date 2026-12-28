import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { QueueStrip, WorkStrip } from './Strips'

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

it('keeps queued messages visible and removable while approval blocks send now', () => {
  const html = renderToStaticMarkup(
    <QueueStrip items={[{ id: '1', text: 'after approval', images: 0 }]}
      sendNowDisabled onEdit={noop} onDrop={noop} onSendNow={noop} />
  )
  expect(html).toContain('after approval')
  const disabled = html.match(/<button [^>]* disabled=""[^>]*>/g)
  expect(disabled).toHaveLength(1)
  expect(disabled?.[0]).toContain('chat-queue-send')
})

it('keeps the footer empty when idle and folds tasks and agents into one control', () => {
  expect(renderToStaticMarkup(<WorkStrip tasks={[]} agents={[]} delegations={[]} />)).toBe('')
  const html = renderToStaticMarkup(
    <WorkStrip tasks={[{ id: '1', label: 'background command' }]}
      agents={[{ id: '2', label: 'agent name', steps: 1 }]} delegations={[]} />
  )
  expect(html.match(/<button /g)).toHaveLength(1)
  expect(html).toMatch(/백그라운드 2개|2 in background/)
  expect(html).toContain('aria-expanded="false"')
  expect(html).not.toContain('background command')
  expect(html).not.toContain('agent name')
})

it('offers removal without editing into a hidden composer during a question', () => {
  const html = renderToStaticMarkup(
    <QueueStrip items={[{ id: '1', text: 'later', images: 0 }]}
      sendNowDisabled onDrop={noop} onSendNow={noop} />
  )
  expect(html.match(/<button /g)).toHaveLength(2)
  expect(html).not.toContain('lucide-pencil')
  expect(html).toContain('lucide-x')
})
