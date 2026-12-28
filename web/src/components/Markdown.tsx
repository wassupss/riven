import { isValidElement, memo } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { ReplyMark } from '../lib/cliChat'
import { replyInk } from './replyInk'
import { CodeBlock } from './ui/code-block'

const components: Components = {
  a: ({ children, href }) => (
    <a href={href} onClick={(e) => e.preventDefault()} title={href}>
      {children}
    </a>
  )
}

// Keep the same code block and its wrap state when a reply settles.
const replyComponents: Components = {
  ...components,
  pre: ({ children }) => {
    if (!isValidElement<{ children?: string; className?: string }>(children) || typeof children.props.children !== 'string') {
      return <pre>{children}</pre>
    }
    const lang = children.props.className?.match(/language-(\S+)/)?.[1].toLowerCase() || 'text'
    const kind = /^(diff|patch)$/.test(lang) ? 'diff' : /^(text|txt|plain|plaintext|log)$/.test(lang) ? 'output' : 'code'
    return <CodeBlock code={children.props.children} kind={kind} title={lang} />
  }
}

// Memoize by text so only the streaming message re-parses each frame.
function MarkdownImpl({ text, cliReply, marks }: { text: string; cliReply?: boolean; marks?: ReplyMark[] }): JSX.Element {
  return (
    <div className="md">
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={marks?.length ? [replyInk(text, marks)] : undefined} components={cliReply ? replyComponents : components}>
        {text}
      </ReactMarkdown>
    </div>
  )
}

export default memo(MarkdownImpl)
