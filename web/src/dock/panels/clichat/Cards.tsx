import { type KeyboardEvent, useLayoutEffect, useRef, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, MessageCircleQuestion, Pencil, SquareTerminal } from 'lucide-react'
import { AnswerRow } from './Answers'
import Markdown from '../../../components/Markdown'
import { useT } from '../../../i18n'
import { scrollWithin } from '../../../lib/scrollWithin'
import { questionAnswers, questionsOf, toolSummary, type CliMenu, type CliPermission, type QuestionReply } from '../../../lib/cliChat'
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

// Move DOM focus, never the real CLI cursor. Only activation sends a command.
function moveChoice(e: KeyboardEvent<HTMLElement>, initial = 0, numbers = false): boolean {
  const rows = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[data-choice]'))
  if (!rows.length) return false
  const at = rows.indexOf(e.target as HTMLElement)
  let index: number
  if (e.key === 'ArrowDown') index = at < 0 ? initial : (at + 1) % rows.length
  else if (e.key === 'ArrowUp') index = at < 0 ? rows.length - 1 : (at + rows.length - 1) % rows.length
  else if (numbers && /^[1-9]$/.test(e.key)) index = Number(e.key) - 1
  else return false
  if (!rows[index]) return false
  e.preventDefault()
  rows[index].focus({ preventScroll: true })
  scrollWithin(rows[index])
  return true
}

function ignoreKey(e: KeyboardEvent): boolean {
  return e.defaultPrevented || e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey
}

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
    <Confirmation
      className="cli-chat-perm"
      tabIndex={-1}
      data-response
      onKeyDown={(e) => {
        if (ignoreKey(e)) return
        if (e.repeat && (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape')) {
          e.preventDefault()
          return
        }
        if (e.key === 'Escape') {
          e.preventDefault()
          window.api.cliChat.answer(chatKey, p.id, 'deny')
        } else moveChoice(e)
      }}
    >
      <ConfirmationTitle state="requested" stateLabel={t('clichat.perm.waiting')}>
        {t('clichat.perm.title', { tool: p.tool })}
      </ConfirmationTitle>
      <ConfirmationRequest className="cli-response-scroll">
        {why && <div className="cli-chat-perm-why">{why}</div>}
        <pre className="cli-chat-perm-input">{command || toolSummary(p.tool, p.input) || JSON.stringify(p.input, null, 2)}</pre>
      </ConfirmationRequest>
      <ConfirmationActions>
        <ConfirmationAction data-choice variant="primary" onClick={() => window.api.cliChat.answer(chatKey, p.id, 'allow')}>
          {t('clichat.perm.allow')}
        </ConfirmationAction>
        <ConfirmationAction data-choice onClick={() => window.api.cliChat.answer(chatKey, p.id, 'deny')}>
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

function focusAnswer(box: HTMLElement): void {
  const target = box.querySelector<HTMLElement>('[data-choice][aria-checked="true"]')
    ?? box.querySelector<HTMLElement>('[data-choice], .cli-ask-input')
  target?.focus({ preventScroll: true })
  scrollWithin(target)
}

export function QuestionCard({
  chatKey,
  q,
  onChoice,
  onTerminal
}: {
  chatKey: string
  q: CliPermission
  onChoice?: (rows: QuestionReply[]) => void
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
  // The panel owns initial focus. A step change replaces the focused button,
  // so move focus to the new question even if the old node is already gone.
  const previousStep = useRef(step)
  useLayoutEffect(() => {
    const box = boxRef.current
    if (!box || previousStep.current === step) return
    previousStep.current = step
    const parent = box.closest('.cli-response')
    if (parent) parent.scrollTop = 0
    focusAnswer(box)
  }, [step])
  const at = Math.min(step, Math.max(0, qs.length - 1))
  const question = qs[at]
  const last = at === qs.length - 1
  const answers = questionAnswers(qs, picked, other)
  const answered = (i: number): boolean => (picked[i] ?? []).length > 0 || !!(other[i] ?? '').trim()
  const send = (a: Record<string, string | string[]> | null): void => {
    if (!a) return
    window.api.cliChat.question(chatKey, q.id, a)
    onChoice?.(qs.map(({ question }) => {
      const value = a[question]
      return { question, answers: Array.isArray(value) ? value : [value] }
    }))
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
  if (!question) return <BlockedNotice blocked="menu" onTerminal={onTerminal} />
  const typed = (other[at] ?? '').trim()
  const cancel = (): void => window.api.cliChat.answer(chatKey, q.id, 'cancel')
  return (
    <div
      ref={boxRef}
      data-response
      tabIndex={-1}
      className="outline-none"
      onFocus={(e) => {
        if (e.target === e.currentTarget) focusAnswer(e.currentTarget)
      }}
      onKeyDown={(e) => {
        if (ignoreKey(e)) return
        const target = e.target as HTMLElement
        if (e.key === 'Escape') {
          e.preventDefault()
          cancel()
          return
        }
        if (target.tagName === 'INPUT' && e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
        if (moveChoice(e)) return
        if (target.hasAttribute('data-choice') && (e.key === ' ' || e.key === 'Enter')) {
          e.preventDefault()
          if (e.repeat) return
          if (e.key === 'Enter' && (question.multiSelect || (last && target.getAttribute('aria-checked') === 'true'))) advance()
          else target.click()
          return
        }
        const n = Number(e.key)
        if (n >= 1 && n <= question.options.length) {
          e.preventDefault()
          if (!e.repeat) pick(question.options[n - 1].label)
        } else if (e.key === 'Enter' && target === e.currentTarget) {
          e.preventDefault()
          if (!e.repeat) advance()
        }
      }}
    >
      <Card className="cli-ask">
        <div className="cli-response-scroll cli-ask-body">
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

          {at > 0 && (
            <div className="cli-ask-trail">
              {qs.slice(0, at).map((x, i) => (
                <Button key={i} type="button" variant="ghost" className="h-auto min-w-0 gap-3 whitespace-normal px-2 py-1.5 text-left"
                  onClick={() => setStep(i)}>
                  <AnswerRow question={x.question} answers={[...(picked[i] ?? []), (other[i] ?? '').trim()].filter(Boolean)} />
                  <Pencil size={12} aria-hidden className="shrink-0 text-[var(--fg-dim)]" />
                </Button>
              ))}
            </div>
          )}

          <div className="cli-ask-q">{question.question}</div>
          {question.multiSelect && <div className="cli-ask-hint">{t('ask.multi')}</div>}

          <div className="cli-ask-opts" role={question.multiSelect ? 'group' : 'radiogroup'}>
            {question.options.map((o, i) => {
              const on = (picked[at] ?? []).includes(o.label)
              return (
                <Button
                  data-choice
                  key={o.label}
                  type="button"
                  role={question.multiSelect ? 'checkbox' : 'radio'}
                  aria-checked={on}
                  className={cn('cli-ask-opt h-auto whitespace-normal', on && 'on')}
                  onClick={(e) => {
                    e.currentTarget.focus({ preventScroll: true })
                    pick(o.label)
                  }}
                >
                  <span className={cn('cli-ask-mark', question.multiSelect && 'box')}>
                    {on && <Check size={11} strokeWidth={3} />}
                  </span>
                  <span className="cli-ask-opt-text">
                    <span className="cli-ask-opt-label">{o.label}</span>
                    {o.description && <span className="cli-ask-opt-desc">{o.description}</span>}
                  </span>
                  {i < 9 && <kbd className="cli-ask-key">{i + 1}</kbd>}
                </Button>
              )
            })}
          </div>
        </div>
        <label className={cn('cli-ask-opt cli-ask-other', typed && 'on')}>
          <span className={cn('cli-ask-mark', question.multiSelect && 'box')}>
            {typed && <Check size={11} strokeWidth={3} />}
          </span>
          <Input
            aria-label={t('ask.otherPlaceholder')}
            className="cli-ask-input h-auto"
            value={other[at] ?? ''}
            placeholder={t('ask.otherPlaceholder')}
            onChange={(e) => {
              setOther({ ...other, [at]: e.target.value })
              if (!question.multiSelect) setPicked({ ...picked, [at]: [] })
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !ignoreKey(e) && !e.repeat) {
                e.preventDefault()
                advance()
              }
            }}
          />
        </label>

        <div className="cli-ask-foot">
          {/* Dismissing is not refusing and not an error: the agent is told the
              person cancelled, and the call shows as cancelled. */}
          <Button size="sm" variant="ghost" onClick={cancel}>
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
          <span className="cli-choice-hint">{t(question.multiSelect ? 'ask.multiKeys' : 'ask.keys')}</span>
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
      </Card>
    </div>
  )
}

export function MenuCard({
  chatKey,
  menu,
  plan,
  onChoice,
  onTerminal
}: {
  chatKey: string
  menu: CliMenu
  plan: string | null
  onChoice?: (rows: QuestionReply[]) => void
  onTerminal: () => void
}): JSX.Element {
  const t = useT()
  // The text option ("Tell Claude what to change"): typed here, then the
  // keys go to the TUI in one go.
  const [typing, setTyping] = useState<number | null>(null)
  const [text, setText] = useState('')
  const [cursor, setCursor] = useState(menu.selected)
  const cancel = (): void => window.api.cliChat.keys(chatKey, '\x1b')
  const choose = (i: number, value?: string): void => {
    if (menu.options[i].input && !value) {
      setTyping(i)
      return
    }
    window.api.cliChat.menu(chatKey, i, value)
    onChoice?.([{ question: menu.title || t('ask.title'), answers: [value || menu.options[i].label] }])
  }
  return (
    <Card
      className="cli-chat-menu"
      tabIndex={-1}
      data-response
      onKeyDown={(e) => {
        if (ignoreKey(e)) return
        if (e.repeat && (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape')) {
          e.preventDefault()
          return
        }
        if (e.key === 'Escape') {
          e.preventDefault()
          if (typing === null) cancel()
          else {
            e.currentTarget.querySelectorAll<HTMLElement>('[data-choice]')[typing]?.focus()
            setTyping(null)
          }
          return
        }
        if ((e.target as HTMLElement).tagName === 'INPUT') return
        // A CLI menu can grant persistent access. Never accept on arrival or key repeat.
        moveChoice(e, menu.selected, true)
      }}
    >
      <CardContent className="cli-response-scroll space-y-2">
        {plan && (
          <div className="cli-chat-plan">
            <Markdown text={plan} />
          </div>
        )}
        <div className="cli-ask-q">{menu.title || t('clichat.menu.title')}</div>
        <div className="cli-ask-opts">
          {menu.options.map((o, i) => (
            <Button
              data-choice
              key={i}
              className={cn('cli-ask-opt h-auto whitespace-normal', i === cursor && 'border-[var(--accent-border)] on')}
              onFocus={() => setCursor(i)}
              onClick={() => {
                setCursor(i)
                choose(i)
              }}
            >
              <span className="cli-ask-opt-text">{o.label}</span>
              {i < 9 && <kbd className="cli-ask-key">{i + 1}</kbd>}
            </Button>
          ))}
        </div>
      </CardContent>
      <CardFooter>
        {typing != null && (
          <div className="flex w-full gap-1.5">
            <Input
              className="min-w-0 flex-1"
              autoFocus
              value={text}
              placeholder={menu.options[typing]?.label}
              onFocus={(e) => scrollWithin(e.currentTarget)}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !ignoreKey(e) && !e.repeat && text.trim()) {
                  e.preventDefault()
                  choose(typing, text.trim())
                }
              }}
            />
            <Button size="sm" variant="primary" disabled={!text.trim()} onClick={() => choose(typing, text.trim())}>
              {t('ask.send')}
            </Button>
          </div>
        )}
        <Button size="sm" variant="ghost" onClick={cancel}>
          {t('clichat.menu.cancel')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          title={t('clichat.showTerminal')}
          aria-label={t('clichat.showTerminal')}
          onClick={onTerminal}
        >
          <SquareTerminal size={13} />
        </Button>
        <span className="cli-ask-grow" />
        <span className="cli-choice-hint">{t('ask.confirmKeys')}</span>
      </CardFooter>
    </Card>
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
