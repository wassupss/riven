import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { buildTurns, initialModel, reduce, withPending } from '../../../lib/cliChat'
import { TurnView } from './TurnView'

vi.mock('../../../state/cliChats', () => ({ wakeNotices: () => null }))
vi.mock('../chatkit/Code', () => ({}))
vi.mock('../../../lib/hostWindow', () => ({ activeDoc: vi.fn() }))

it('renders image-only pending messages as accessible thumbnails inside buttons', () => {
  const previews = ['data:image/png;base64,AAAA', 'data:image/jpeg;base64,BBBB']
  const pending = reduce(initialModel(), { kind: 'sent', key: 'chat', id: 'paste', text: '', previews })
  const [turn] = buildTurns(withPending(pending))
  const html = renderToStaticMarkup(<TurnView chatKey="chat" turn={turn} agents={{}} />)
  expect(html.match(/<button [^>]*class="cli-chat-thumb" aria-label=/g)).toHaveLength(2)
  for (const url of previews) expect(html).toContain(`src="${url}"`)
})

it('folds tool runs without mounting command results or counting cancellations as errors', () => {
  const [turn] = buildTurns([
    { kind: 'tool', key: 'a', name: 'Bash', toolId: 'a', input: { command: 'echo hello' } },
    { kind: 'toolResult', key: 'ar', toolId: 'a', text: 'private output', isError: false },
    { kind: 'tool', key: 'b', name: 'Read', toolId: 'b', input: { file_path: 'README.md' } },
    { kind: 'toolResult', key: 'br', toolId: 'b', text: 'riven: the user cancelled', isError: true }
  ])
  const html = renderToStaticMarkup(<TurnView chatKey="chat" turn={turn} agents={{}} />)
  expect(html).toContain('Bash · Read')
  expect(html).toContain('aria-expanded="false"')
  expect(html).not.toContain('private output')
  expect(html).not.toContain('data-state="error"')
})

it('shows the active command in the collapsed trace', () => {
  const [turn] = buildTurns([
    { kind: 'tool', key: 'a', name: 'Read', toolId: 'a', input: {} },
    { kind: 'toolResult', key: 'ar', toolId: 'a', text: 'previous output', isError: false },
    { kind: 'tool', key: 'b', name: 'Bash', toolId: 'b', input: { command: 'npm test' } }
  ])
  const html = renderToStaticMarkup(<TurnView chatKey="chat" turn={turn} agents={{}} live />)
  expect(html).toContain('Bash npm test')
  expect(html).toContain('status-wave')
  expect(html).not.toContain('previous output')
})

it('updates the plan in place and keeps it separate from surrounding tools', () => {
  const [turn] = buildTurns([
    { kind: 'tool', key: 'a', name: 'update_plan', toolId: 'a', input: { plan: [{ step: 'Inspect', status: 'in_progress' }] } },
    { kind: 'toolResult', key: 'ar', toolId: 'a', text: 'updated', isError: false },
    { kind: 'tool', key: 'b', name: 'Bash', toolId: 'b', input: { command: 'npm test' } },
    { kind: 'toolResult', key: 'br', toolId: 'b', text: 'ok', isError: false },
    { kind: 'tool', key: 'c', name: 'update_plan', toolId: 'c', input: { plan: [
      { step: 'Inspect', status: 'completed' }, { step: 'Verify', status: 'in_progress' }
    ] } },
    { kind: 'toolResult', key: 'cr', toolId: 'c', text: 'updated', isError: false }
  ])
  const html = renderToStaticMarkup(<TurnView chatKey="chat" turn={turn} agents={{}} live />)
  expect(html.match(/ui-plan-count/g)).toHaveLength(1)
  expect(html).toContain('1/2')
  expect(html).toContain('Verify')
  expect(html).toContain('npm test')
})

it('shows Claude todos and retains the original trace for failed or unrecognized calls', () => {
  const render = (status: string, isError: boolean) => {
    const [turn] = buildTurns([
      { kind: 'tool', key: 'a', name: 'TodoWrite', toolId: 'a', input: { todos: [{ content: '검증', status }] } },
      { kind: 'toolResult', key: 'ar', toolId: 'a', text: '', isError }
    ])
    return renderToStaticMarkup(<TurnView chatKey="chat" turn={turn} agents={{}} />)
  }
  expect(render('pending', false)).toContain('검증')
  expect(render('pending', true)).toContain('TodoWrite')
  expect(render('unknown', false)).toContain('TodoWrite')
})

it('aligns reasoning with tool groups and keeps its details folded', () => {
  const [turn] = buildTurns([
    { kind: 'thinking', key: 't', text: 'hidden detail' },
    { kind: 'tool', key: 'a', name: 'Read', toolId: 'a', input: {} },
    { kind: 'toolResult', key: 'ar', toolId: 'a', text: 'done', isError: false },
    { kind: 'tool', key: 'b', name: 'Grep', toolId: 'b', input: {} },
    { kind: 'toolResult', key: 'br', toolId: 'b', text: 'done', isError: false }
  ])
  const html = renderToStaticMarkup(<TurnView chatKey="chat" turn={turn} agents={{}} />)
  expect(html.match(/class="ui-trace-row"/g)).toHaveLength(2)
  expect(html).toContain('cli-chat-brain')
  expect(html).toContain('cli-chat-layers')
  expect(html).not.toContain('hidden detail')
})

it('retains the same table and code structure when a streamed reply settles across two records', () => {
  const [turn] = buildTurns([
    { kind: 'text', key: 'a', msgId: 'm', text: '**결과**\n\n|A|B|\n|---|---|\n|1|2|' },
    { kind: 'text', key: 'b', msgId: 'm', text: '```js\nconst a = 1\n```' }
  ])
  const stream = { text: '결과', keys: ['a', 'b'], final: true, onGrow: vi.fn(), onSettled: vi.fn() }
  const before = renderToStaticMarkup(<TurnView chatKey="chat" turn={turn} agents={{}} stream={stream} />)
  const after = renderToStaticMarkup(<TurnView chatKey="chat" turn={turn} agents={{}} />)
  expect(before).toBe(after)
  expect(before.match(/<strong>결과<\/strong>/g)).toHaveLength(1)
  expect(before).toContain('<table>')
  expect(before).toContain('ui-code-block')
})

it('keeps a compaction and its summary in one collapsed row at the start of history', () => {
  const turns = buildTurns([
    { kind: 'compact', key: 'c', trigger: 'auto', preTokens: 145000 },
    { kind: 'note', key: 'n', level: 'summary', text: 'private summary' }
  ])
  expect(turns).toHaveLength(1)
  const html = renderToStaticMarkup(<TurnView chatKey="chat" turn={turns[0]} agents={{}} />)
  expect(html.match(/<button /g)).toHaveLength(1)
  expect(html).toContain('aria-expanded="false"')
  expect(html).toContain('145k')
  expect(html).toMatch(/자동 압축|auto-compacted/)
  expect(html).not.toContain('private summary')
})

it('omits missing token counts and empty summary controls', () => {
  const [turn] = buildTurns([{ kind: 'compact', key: 'c', trigger: 'manual', preTokens: 0 }])
  const html = renderToStaticMarkup(<TurnView chatKey="chat" turn={turn} agents={{}} />)
  expect(html).toMatch(/수동 압축|manually compacted/)
  expect(html).not.toContain('cli-compact-count')
  expect(html).not.toContain('<button')
})
