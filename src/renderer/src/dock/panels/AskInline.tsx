import { useEffect, useRef, useState } from 'react'
import { useAskUser } from '../../state/askUser'
import { useT } from '../../i18n'
import { scrollWithin } from '../../lib/scrollWithin'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { Card, CardContent, CardFooter } from '@/components/ui/card'

// Option buttons: a neutral row. Only the keyboard's selection takes the accent border.
const OPT =
  'h-auto w-full justify-start whitespace-normal rounded-[var(--radius-full)] bg-[var(--bg)] px-[11px] py-1.5 text-left text-[length:var(--text-xs)] text-[var(--fg)] hover:border-[var(--edge-strong)] hover:bg-[var(--hover)]'
const OPT_ON = 'border-[var(--accent-border)] bg-[var(--hover)]'
const QUESTION = 'mb-2 text-[length:var(--text-sm)] leading-[1.5] whitespace-pre-wrap text-[var(--fg)]'
const INPUT =
  'box-border h-[var(--ctl-h)] min-w-0 flex-auto rounded-[var(--radius-sm)] border border-[var(--edge)] bg-[var(--bg)] px-2.5 font-[inherit] text-[length:var(--text-sm)] text-[var(--fg)] placeholder:text-[var(--fg-dim)] placeholder:opacity-70 focus:border-[var(--accent-border)] focus:outline-none'

// The `ask_user` prompt, rendered INSIDE the conversation that asked it. Besides
// the agent's options you can type your own answer or dismiss the question, so a
// choice list never traps you into an answer that doesn't fit.
export default function AskInline({ chatKey }: { chatKey: string }): JSX.Element | null {
  const t = useT()
  const req = useAskUser((s) => s.pending.find((r) => r.chatKey === chatKey && !r.mirror))
  const answer = useAskUser((s) => s.answer)
  const cancel = useAskUser((s) => s.cancel)
  const dismiss = useAskUser((s) => s.dismiss)
  const [text, setText] = useState('')
  const [sel, setSel] = useState(0)
  const boxRef = useRef<HTMLDivElement>(null)
  const optsRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setText('')
    setSel(0)
    scrollWithin(boxRef.current)
    // Take focus so the arrow keys work immediately: the question is the thing
    // blocking the agent, so it owns the keyboard until answered.
    optsRef.current?.focus({ preventScroll: true })
  }, [req?.id])

  if (!req) return null

  // The agent hung up before an answer arrived. Say so rather than leaving live
  // looking buttons that quietly do nothing.
  if (req.expired)
    return (
      <div ref={boxRef}>
        <Card className="cli-chat-ask expired">
          <CardContent>
            <div className="mb-2 text-[length:var(--text-sm)] leading-[1.5] whitespace-pre-wrap text-[var(--fg-dim)]">{req.question}</div>
          </CardContent>
          <CardFooter>
            <span className="flex-1 text-[length:var(--text-2xs)] text-[var(--fg-dim)]">{t('ask.expired')}</span>
            <Button size="sm" variant="ghost" onClick={() => dismiss(req.id)}>
              {t('common.close')}
            </Button>
          </CardFooter>
        </Card>
      </div>
    )

  const submitText = (): void => {
    const v = text.trim()
    if (v) answer(req.id, v)
  }

  return (
    <div ref={boxRef}>
      <Card className="cli-chat-ask">
        <CardContent>
          <div className={QUESTION}>{req.question}</div>
          {/* Vertical list: ↑/↓ moves, Enter picks, Esc dismisses. */}
          <div
            className="flex flex-col gap-1 outline-none"
            ref={optsRef}
            tabIndex={0}
            role="listbox"
            aria-activedescendant={`ask-opt-${sel}`}
            onKeyDown={(e) => {
              const n = req.options.length
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                // Past the last option the selection lands on the free-text field, so
                // the whole prompt is one continuous keyboard list.
                if (sel >= n - 1) {
                  inputRef.current?.focus()
                  setSel(n)
                } else setSel(sel + 1)
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setSel((i) => (i - 1 + n) % n)
              } else if (e.key === 'Enter') {
                e.preventDefault()
                answer(req.id, req.options[sel])
              } else if (e.key === 'Escape') {
                e.preventDefault()
                cancel(req.id)
              }
            }}
          >
            {req.options.map((o, i) => (
              <Button
                key={i}
                id={`ask-opt-${i}`}
                role="option"
                aria-selected={i === sel}
                className={`${OPT}${i === sel ? ` ${OPT_ON}` : ''}`}
                onMouseEnter={() => setSel(i)}
                onClick={() => answer(req.id, o)}
              >
                {o}
              </Button>
            ))}
          </div>
          <div className="mt-2 flex gap-1.5">
            {/* A plain input, not the Input component: Input does not forward the ref
                the arrow keys focus this field through. */}
            <input
              ref={inputRef}
              className={cn(INPUT, sel === req.options.length && 'border-[var(--accent-border)]')}
              value={text}
              placeholder={t('ask.otherPlaceholder')}
              onFocus={() => setSel(req.options.length)}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowUp' && !text) {
                  // Empty field → step back into the option list.
                  e.preventDefault()
                  optsRef.current?.focus()
                  setSel(req.options.length - 1)
                } else if (e.key === 'Enter') {
                  e.preventDefault()
                  submitText()
                } else if (e.key === 'Escape') cancel(req.id)
              }}
            />
          </div>
        </CardContent>
        <CardFooter>
          <Button size="sm" variant="primary" disabled={!text.trim()} onClick={submitText}>
            {t('ask.send')}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => cancel(req.id)}>
            {t('ask.cancel')}
          </Button>
        </CardFooter>
      </Card>
    </div>
  )
}
