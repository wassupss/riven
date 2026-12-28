import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { Attachment } from './attachment'

vi.mock('../ImageLightbox', () => ({ viewImage: vi.fn() }))

it('gives each image separate preview and remove buttons with its name', () => {
  const html = renderToStaticMarkup(<Attachment name="shot.png" path="/shot.png" image size={1536000}
    preview="data:image/png;base64,AAAA" onRemove={vi.fn()} />)
  expect(html).toContain('PNG · 1.5 MB')
  expect(html.match(/aria-label="[^"]*shot.png[^"]*"/g)).toHaveLength(2)
})

it('does not invent sizes or add a preview action for paths from the explorer', () => {
  const html = renderToStaticMarkup(<Attachment name="main.tf" path="/main.tf" image={false} onRemove={vi.fn()} />)
  expect(html).toContain('>TF<')
  expect(html.match(/<button/g)).toHaveLength(1)
  expect(html).not.toContain('0 B')
})
