import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { CompactStatus } from './Compaction'
import Composer from './Composer'

vi.mock('../../../lib/hostWindow', () => ({ activeDoc: vi.fn() }))
vi.mock('../../../state/roster', () => ({ rosterFor: () => [] }))
vi.mock('../chatkit/Schedule', () => ({ default: () => null }))

it('keeps the activity line above the draft and outside the action row', () => {
  const render = (busy: boolean) => renderToStaticMarkup(
    <Composer chatKey="c" workspace="w" cwd="/w" cli="codex" busy={busy} waiting={false}
      canSchedule={false} dead={false} parked={false} getTitle={() => ''} controls={<span>model</span>}
      status={busy && <div className="cli-chat-status-row"><span>작업 중</span></div>} onSubmit={vi.fn()} onStop={vi.fn()} />
  )
  const active = render(true)
  expect(active).toContain('<div class="cli-chat-status-row"><span>작업 중</span></div><textarea')
  expect(active).toMatch(/<div class="chat-actions"><span>model<\/span><div class="chat-actions-spacer"><\/div><button[^>]*cli-chat-send stop/)
  expect(render(false)).toContain('<div class="chat-composer cli-chat-composer"><textarea')
})

it('shows compaction without a fictitious percentage or a stale tool label', () => {
  const html = renderToStaticMarkup(<CompactStatus />)
  expect(html).toContain('role="status"')
  expect(html).toMatch(/대화 압축 중|Compacting conversation/)
  expect(html).not.toContain('aria-valuenow')
  expect(html).not.toContain('cli-chat-detail')
})
