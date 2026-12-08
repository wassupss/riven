import { useEffect, useRef, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, MessageCircleQuestion, SquareTerminal } from 'lucide-react'
import Markdown from '../../../components/Markdown'
import { useT } from '../../../i18n'
import { scrollWithin } from '../../../lib/scrollWithin'
import {
  questionAnswers,
  questionsOf,
  toolSummary,
  type CliMenu,
  type CliPermission
} from '../../../lib/cliChat'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { Card, CardContent, CardFooter } from '@/components/ui/card'
import {
  Confirmation,
  ConfirmationAction,
  ConfirmationActions,
  ConfirmationRequest,
  ConfirmationTitle
} from '@/components/ui/confirmation'

// What the CLI asks the person, drawn by riven instead of the TUI:
// - a permission request (PermissionRequest hook, answered through it);
// - an AskUserQuestion (the same hook; the answers go back as its input);
// - a numbered menu on the screen (plan approval, the folder trust dialog, a
//   permission dialog left to the CLI), answered with arrow keys + Enter.
// Every card can hand the question to the terminal view instead.

// The question and menu rows. Neutral tones; only the keyboard's selection takes the accent.
const QUESTION = 'text-[length:var(--text-sm)] leading-[1.5] whitespace-pre-wrap text-[var(--fg)]'
const OPT =
  'h-auto w-full justify-start whitespace-normal rounded-[var(--radius-full)] bg-[var(--bg)] px-[11px] py-1.5 text-left text-[length:var(--text-xs)] text-[var(--fg)] hover:border-[var(--edge-strong)] hover:bg-[var(--hover)]'
// With a description under the label it is two lines: a pill that tall is a blob.
const OPT_TWO = 'items-start rounded-[var(--radius-md)]'
const OPT_ON = 'border-[var(--accent-border)] bg-[var(--hover)]'
const INPUT =
  'min-w-0 flex-auto bg-[var(--bg)]'

export function PermissionCard({
  chatKey,
  p,
  onTerminal
}: {
  chatKey: string
  p: CliPermission
  onTerminal: () => void
}): JSX.Element {
  const t = useT()
  // The whole command, not its first 140 characters: what is being allowed is
  // often at the end of a chained line (… && git checkout -- .).
  const o = (p.input && typeof p.input === 'object' ? p.input : {}) as Record<string, unknown>
  const command = p.tool === 'Bash' && typeof o.command === 'string' ? o.command.trim() : ''
  // What the agent said the call is for (Bash sends one with every command).
  const why = typeof o.description === 'string' ? o.description.trim() : ''
  return (
    <Confirmation className="cli-chat-perm">
      <ConfirmationTitle state="requested" stateLabel={t('clichat.perm.waiting')}>
        {t('clichat.perm.title', { tool: p.tool })}
      </ConfirmationTitle>
      <ConfirmationRequest>
        {why && <div className="cli-chat-perm-why">{why}</div>}
        <pre className="cli-chat-perm-input">
          {command || toolSummary(p.tool, p.input) || JSON.stringify(p.input, null, 2)}
        </pre>
      </ConfirmationRequest>
      <ConfirmationActions>
        <ConfirmationAction variant="primary" onClick={() => window.api.cliChat.answer(chatKey, p.id, 'allow')}>
          {t('clichat.perm.allow')}
        </ConfirmationAction>
        <ConfirmationAction onClick={() => window.api.cliChat.answer(chatKey, p.id, 'deny')}>
          {t('clichat.perm.deny')}
        </ConfirmationAction>
        <ConfirmationAction
          variant="ghost"
          onClick={() => {
            window.api.cliChat.answer(chatKey, p.id, 'terminal')
            onTerminal()
          }}
        >
          <SquareTerminal size={13} />
          {t('clichat.perm.terminal')}
        </ConfirmationAction>
      </ConfirmationActions>
    </Confirmation>
  )
}

export function QuestionCard({
  chatKey,
  q,
  onTerminal
}: {
  chatKey: string
  q: CliPermission
  onTerminal: () => void
}): JSX.Element {
  const t = useT()
  const qs = questionsOf(q.input)
  const [picked, setPicked] = useState<Record<number, string[]>>({})
  const [other, setOther] = useState<Record<number, string>>({})
  // Several questions are asked one at a time. All of them laid out at once
  // was a wall of options, and nothing said which were still unanswered.
  const [step, setStep] = useState(0)
  const boxRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    setStep(0)
    scrollWithin(boxRef.current)
  }, [q.id])
  const at = Math.min(step, Math.max(0, qs.length - 1))
  const question = qs[at]
  const last = at === qs.length - 1
  const answers = questionAnswers(qs, picked, other)
  const answered = (i: number): boolean => (picked[i] ?? []).length > 0 || !!(other[i] ?? '').trim()
  const send = (a: Record<string, string | string[]> | null): void => {
    if (a) window.api.cliChat.question(chatKey, q.id, a)
  }
  const advance = (): void => {
    if (!answered(at)) return
    if (last) send(answers)
    else setStep(at + 1)
  }
  const pick = (label: string): void => {
    const multi = question.multiSelect
    const cur = picked[at] ?? []
    const next = multi ? (cur.includes(label) ? cur.filter((l) => l !== label) : [...cur, label]) : [label]
    const nextPicked = { ...picked, [at]: next }
    setPicked(nextPicked)
    if (multi) return
    setOther({ ...other, [at]: '' })
    // One single-choice question: a click is the answer. In a series a click
    // moves on, and the last one waits for Send so the answers can be looked
    // over first.
    if (qs.length === 1) send(questionAnswers(qs, nextPicked, {}))
    else if (!last) setStep(at + 1)
  }
  if (!question) return <div ref={boxRef} />
  const typed = (other[at] ?? '').trim()
  return (
    <div ref={boxRef}>
      <div
        className="cli-ask"
        tabIndex={-1}
        onKeyDown={(e) => {
          // 1-9 pick an option; not while typing an own answer.
          if ((e.target as HTMLElement).tagName === 'INPUT' || e.metaKey || e.ctrlKey || e.altKey) return
          const n = Number(e.key)
          if (n >= 1 && n <= question.options.length) {
            e.preventDefault()
            pick(question.options[n - 1].label)
          } else if (e.key === 'Enter') {
            e.preventDefault()
            advance()
          }
        }}
      >
        <div className="cli-ask-head">
          <MessageCircleQuestion size={14} className="cli-ask-icon" />
          <span className="cli-ask-kicker">{question.header || t('ask.title')}</span>
          {qs.length > 1 && (
            <div className="cli-ask-steps" aria-label={t('ask.step', { n: at + 1, total: qs.length })}>
              {qs.map((x, i) => (
                <button
                  key={i}
                  type="button"
                  className={cn('cli-ask-seg', i === at && 'on', answered(i) && 'done')}
                  // Back to any step, forward only over ones already answered.
                  disabled={i > at && !qs.slice(0, i).every((_, j) => answered(j))}
                  title={x.header || x.question}
                  onClick={() => setStep(i)}
                />
              ))}
              <span className="cli-ask-count">
                {at + 1} / {qs.length}
              </span>
            </div>
          )}
        </div>

        {/* What was already answered, one line each; a click goes back to it. */}
        {at > 0 && (
          <div className="cli-ask-trail">
            {qs.slice(0, at).map((x, i) => (
              <button key={i} type="button" className="cli-ask-past" onClick={() => setStep(i)}>
                <Check size={11} />
                <span className="cli-ask-past-q">{x.header || x.question}</span>
                <span className="cli-ask-past-a">{[...(picked[i] ?? []), (other[i] ?? '').trim()].filter(Boolean).join(', ')}</span>
              </button>
            ))}
          </div>
        )}

        <div className="cli-ask-q">{question.question}</div>
        {question.multiSelect && <div className="cli-ask-hint">{t('ask.multi')}</div>}

        <div className="cli-ask-opts" role={question.multiSelect ? 'group' : 'radiogroup'}>
          {question.options.map((o, i) => {
            const on = (picked[at] ?? []).includes(o.label)
            return (
              <button
                key={o.label}
                type="button"
                role={question.multiSelect ? 'checkbox' : 'radio'}
                aria-checked={on}
                className={cn('cli-ask-opt', on && 'on')}
                onClick={() => pick(o.label)}
              >
                <span className={cn('cli-ask-mark', question.multiSelect && 'box')}>{on && <Check size={11} strokeWidth={3} />}</span>
                <span className="cli-ask-opt-text">
                  <span className="cli-ask-opt-label">{o.label}</span>
                  {o.description && <span className="cli-ask-opt-desc">{o.description}</span>}
                </span>
                {i < 9 && <kbd className="cli-ask-key">{i + 1}</kbd>}
              </button>
            )
          })}
          {/* An own answer is one more option, not a separate form under them. */}
          <label className={cn('cli-ask-opt cli-ask-other', typed && 'on')}>
            <span className={cn('cli-ask-mark', question.multiSelect && 'box')}>{typed && <Check size={11} strokeWidth={3} />}</span>
            <input
              className="cli-ask-input"
              value={other[at] ?? ''}
              placeholder={t('ask.otherPlaceholder')}
              onChange={(e) => {
                setOther({ ...other, [at]: e.target.value })
                if (!question.multiSelect) setPicked({ ...picked, [at]: [] })
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  advance()
                }
              }}
            />
          </label>
        </div>

        <div className="cli-ask-foot">
          {/* Dismissing is not refusing and not an error: the agent is told the
              person cancelled, and the call shows as cancelled. */}
          <Button size="sm" variant="ghost" onClick={() => window.api.cliChat.answer(chatKey, q.id, 'cancel')}>
            {t('ask.cancel')}
          </Button>
          {/* Icon only: with its label the row wrapped in a narrow panel and
              pushed Send onto a line of its own. */}
          <Button
            size="sm"
            variant="ghost"
            title={t('clichat.perm.terminal')}
            aria-label={t('clichat.perm.terminal')}
            onClick={() => {
              window.api.cliChat.question(chatKey, q.id, null)
              onTerminal()
            }}
          >
            <SquareTerminal size={13} />
          </Button>
          <span className="cli-ask-grow" />
          {at > 0 && (
            <Button size="sm" onClick={() => setStep(at - 1)}>
              <ChevronLeft size={13} /> {t('ask.back')}
            </Button>
          )}
          {/* A lone single-choice question is answered by the click itself. */}
          {(qs.length > 1 || question.multiSelect || !!typed) && (
            <Button size="sm" variant="primary" disabled={last ? !answers : !answered(at)} onClick={advance}>
              {last ? t('ask.send') : t('ask.next')}
              {!last && <ChevronRight size={13} />}
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}

export function MenuCard({
  chatKey,
  menu,
  plan,
  onTerminal
}: {
  chatKey: string
  menu: CliMenu
  plan: string | null
  onTerminal: () => void
}): JSX.Element {
  const t = useT()
  // The text option ("Tell Claude what to change"): typed here, then the
  // keys go to the TUI in one go.
  const [typing, setTyping] = useState<number | null>(null)
  const [text, setText] = useState('')
  const boxRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    setTyping(null)
    setText('')
    scrollWithin(boxRef.current)
  }, [menu.title])
  return (
    <div ref={boxRef}>
      <Card className="cli-chat-ask cli-chat-menu">
        <CardContent className="space-y-2.5">
          {plan && (
            <div className="cli-chat-plan">
              <Markdown text={plan} />
            </div>
          )}
          <div className={QUESTION}>{menu.title || t('clichat.menu.title')}</div>
          <div className="flex flex-col gap-1 outline-none">
            {menu.options.map((o, i) => (
              <Button
                key={i}
                className={cn(OPT, i === menu.selected && OPT_ON)}
                onClick={() => (o.input ? setTyping(i) : window.api.cliChat.menu(chatKey, i))}
              >
                {i + 1}. {o.label}
              </Button>
            ))}
          </div>
          {typing != null && (
            <div className="mt-2 flex gap-1.5">
              <Input
                className={cn(INPUT, 'border-[var(--accent-border)]')}
                autoFocus
                value={text}
                placeholder={menu.options[typing]?.label}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing && text.trim()) {
                    e.preventDefault()
                    window.api.cliChat.menu(chatKey, typing, text)
                  }
                }}
              />
              <Button size="sm" variant="primary" disabled={!text.trim()} onClick={() => window.api.cliChat.menu(chatKey, typing, text)}>
                {t('ask.send')}
              </Button>
            </div>
          )}
        </CardContent>
        <CardFooter>
          <Button size="sm" variant="ghost" onClick={() => window.api.cliChat.keys(chatKey, '\x1b')}>
            {t('clichat.menu.cancel')}
          </Button>
          <Button size="sm" variant="ghost" onClick={onTerminal}>
            <SquareTerminal size={12} /> {t('clichat.showTerminal')}
          </Button>
        </CardFooter>
      </Card>
    </div>
  )
}

/** A dialog the chat view cannot draw: say so and offer the terminal view. */
export function BlockedNotice({
  blocked,
  screen,
  onTerminal
}: {
  blocked: string
  /** Codex: the heading of the screen it is on, when it could be read. */
  screen?: string | null
  onTerminal: () => void
}): JSX.Element {
  const t = useT()
  return (
    <div className="cli-chat-blocked">
      <span>{blocked === 'menu' && screen ? t('clichat.blocked.screen', { screen }) : t(`clichat.blocked.${blocked}`)}</span>
      <Button size="sm" onClick={onTerminal}>
        <SquareTerminal size={13} /> {t('clichat.showTerminal')}
      </Button>
    </div>
  )
}
