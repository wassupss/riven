import type { Element, ElementContent, Root } from 'hast'
import type { ReplyMark } from '../lib/cliChat'

// ANSI palette indices map to the current UI theme. Truecolor spans borrow
// some foreground contrast so a dark terminal also reads in a light pane.
const palette = ['fg', 'danger', 'success', 'warning', 'accent', 'accent', 'accent', 'fg']

function foreground(color: string | null): string | undefined {
  if (!color) return
  if (/^#[0-9a-f]{6}$/i.test(color)) return `color-mix(in srgb, ${color} 78%, var(--fg))`
  const index = /^ansi(\d+)$/.exec(color)
  if (index) return `var(--${palette[Number(index[1]) % 8]}, var(--fg))`
}

// Source positions are offsets into the *unmodified* preview. Never inject
// Markdown delimiters or HTML. Skip transformed nodes (links, code, escapes).
export function replyInk(text: string, marks: ReplyMark[]) {
  return () => (root: Root): void => {
    let i = 0
    function visit(parent: Root | Element): void {
      const children: ElementContent[] = []
      for (const child of parent.children) {
        if (child.type === 'doctype') continue
        if (child.type === 'element' && !['code', 'pre', 'a'].includes(child.tagName)) visit(child)
        const start = child.position?.start.offset
        const end = child.position?.end.offset
        if (child.type !== 'text' || start == null || end == null || text.slice(start, end) !== child.value) {
          children.push(child)
          continue
        }
        while (i < marks.length && marks[i].end <= start) i++
        let cursor = start
        for (let j = i; j < marks.length && marks[j].start < end; j++) {
          const mark = marks[j]
          const from = Math.max(cursor, mark.start)
          const to = Math.min(end, mark.end)
          if (from >= to) continue
          if (cursor < from) children.push({ type: 'text', value: text.slice(cursor, from) })
          const color = foreground(mark.color)
          children.push({
            type: 'element', tagName: mark.bold ? 'strong' : 'span',
            properties: color ? { style: `color: ${color}` } : {},
            children: [{ type: 'text', value: text.slice(from, to) }]
          })
          cursor = to
        }
        if (cursor < end) children.push(cursor === start ? child : { type: 'text', value: text.slice(cursor, end) })
      }
      parent.children = children
    }
    visit(root)
  }
}
