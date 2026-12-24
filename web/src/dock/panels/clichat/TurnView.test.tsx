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
