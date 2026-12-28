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
