import { memo } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { highlightCode } from './highlight'

const components: Components = {
  a: ({ children, href }) => (
    <a href={href} onClick={(e) => e.preventDefault()} title={href}>
      {children}
    </a>
  )
}

// Only finished CLI replies get token spans. Streaming previews reparse each frame.
const replyComponents: Components = {
  ...components,
  code: ({ children, className }) => {
    const lang = className?.match(/^language-(\S+)/)?.[1].toLowerCase()
    let content = children
    if (lang && typeof children === 'string' && children.length <= 4000) {
      if (lang === 'diff' || lang === 'patch') {
        content = children.split(/(?<=\n)/).map((line, i) => {
          const cls = line.startsWith('+')
            ? 'diff-add'
            : line.startsWith('-')
              ? 'diff-remove'
              : line.startsWith('@@')
                ? 'tok-k'
                : null
          return cls ? (
            <span key={i} className={cls}>
              {line}
            </span>
          ) : (
            line
          )
        })
      } else if (!/^(text|txt|plain|plaintext|log)$/.test(lang)) {
        content = highlightCode(children)
      }
    }
    return <code className={className}>{content}</code>
  }
}

// Memoize by text so only the streaming message re-parses each frame.
function MarkdownImpl({ text, cliReply }: { text: string; cliReply?: boolean }): JSX.Element {
  return (
    <div className="md">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={cliReply ? replyComponents : components}>
        {text}
      </ReactMarkdown>
    </div>
  )
}

export default memo(MarkdownImpl)
