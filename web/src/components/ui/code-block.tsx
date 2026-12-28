import { memo, useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, CodeXml, Copy, FileDiff, SquareTerminal, WrapText, X } from 'lucide-react'
import { useT } from '../../i18n'
import { highlightCode } from '../highlight'
import { Button } from './button'

interface CodeBlockProps {
  code: string
  title: string
  kind?: 'code' | 'diff' | 'command' | 'output'
  action?: ReactNode
}

const Body = memo(function Body({ code, kind }: Pick<CodeBlockProps, 'code' | 'kind'>) {
  if (kind === 'output' || code.length > 4000) return <code>{code}</code>
  if (kind !== 'diff') return <code>{highlightCode(code)}</code>
  return <code>{code.split(/(?<=\n)/).map((line, i) => {
    const cls = line.startsWith('+') ? 'diff-add' : line.startsWith('-') ? 'diff-remove' : line.startsWith('@@') ? 'tok-k' : ''
    return <span key={i} className={cls}>{line}</span>
  })}</code>
})

export const CodeBlock = memo(function CodeBlock({ code, title, kind = 'code', action }: CodeBlockProps) {
  const t = useT()
  const [wrap, setWrap] = useState(kind === 'output' || kind === 'command')
  const [copy, setCopy] = useState<'idle' | 'ok' | 'error'>('idle')
  const timer = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => () => clearTimeout(timer.current), [])
  const save = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(code)
      setCopy('ok')
    } catch {
      setCopy('error')
    }
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopy('idle'), 1500)
  }
  const Icon = kind === 'diff' ? FileDiff : kind === 'code' ? CodeXml : SquareTerminal
  const label = t(copy === 'error' ? 'clichat.copyFailed' : copy === 'ok' ? 'clichat.copied' : 'chat.copy')
  // A single text gutter keeps long logs cheap. Wrapping uses the whole width.
  const count = !wrap && code.length <= 32000 ? code.split('\n', 502).length - Number(code.endsWith('\n')) : 0
  return (
    <div className="ui-code-block" data-wrap={wrap}>
      <div className="ui-code-head">
        <Icon size={14} aria-hidden />
        <span title={title}>{title}</span>
        {action}
        <Button variant="ghost" aria-label={t('settings.wordWrap')} title={t('settings.wordWrap')} aria-pressed={wrap} onClick={() => setWrap(!wrap)}>
          <WrapText size={14} />
        </Button>
        <Button variant="ghost" onClick={save} title={label} aria-label={label} data-copy={copy}>
          {copy === 'ok' ? <Check size={14} /> : copy === 'error' ? <X size={14} /> : <Copy size={14} />}
        </Button>
      </div>
      <pre tabIndex={0} aria-label={title}>
        {count > 1 && count <= 500 && <span aria-hidden className="ui-code-gutter">{Array.from({ length: count }, (_, i) => i + 1).join('\n')}</span>}
        <Body code={code} kind={kind} />
      </pre>
    </div>
  )
})
