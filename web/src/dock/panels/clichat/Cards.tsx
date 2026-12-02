import { useEffect, useRef, useState } from 'react'
import { SquareTerminal } from 'lucide-react'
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
  return (
    <Confirmation className="cli-chat-perm">
      <ConfirmationTitle state="requested" stateLabel={t('clichat.perm.waiting')}>
        {t('clichat.perm.title', { tool: p.tool })}
      </ConfirmationTitle>
      <ConfirmationRequest>
        <pre className="cli-chat-perm-input">{toolSummary(p.tool, p.input) || JSON.stringify(p.input, null, 2)}</pre>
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
  const boxRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    scrollWithin(boxRef.current)
  }, [q.id])
  const answers = questionAnswers(qs, picked, other)
  const send = (a: Record<string, string | string[]> | null): void => {
    if (a) window.api.cliChat.question(chatKey, q.id, a)
  }
  const pick = (i: number, label: string): void => {
    const multi = qs[i].multiSelect
    const cur = picked[i] ?? []
    const next = multi ? (cur.includes(label) ? cur.filter((l) => l !== label) : [...cur, label]) : [label]
    const nextPicked = { ...picked, [i]: next }
    setPicked(nextPicked)
    if (!multi) setOther({ ...other, [i]: '' })
    // One single-choice question: a click is the answer.
    if (qs.length === 1 && !multi) send(questionAnswers(qs, nextPicked, {}))
  }
  return (
    <div ref={boxRef}>
      <Card className="cli-chat-ask cli-chat-question">
        <CardContent className="space-y-2.5">
          {qs.map((question, i) => (
            <div key={i} className="cli-chat-q">
              <div className={QUESTION}>
                {question.header && <span className="cli-chat-q-header">{question.header}</span>}
                {question.question}
              </div>
              <div className="flex flex-col gap-1 outline-none">
                {question.options.map((o) => {
                  const on = (picked[i] ?? []).includes(o.label)
                  return (
                    <Button
                      key={o.label}
                      className={cn(OPT, o.description && OPT_TWO, on && OPT_ON)}
                      title={o.description}
                      onClick={() => pick(i, o.label)}
                    >
                      {question.multiSelect && <span className="cli-chat-check">{on ? '☑' : '☐'}</span>}
                      {/* One column: the button is a flex row, where the label and
                          its description sat side by side and the label was
                          squeezed into a few characters a line. */}
                      <span className="cli-chat-opt-text">
                        <span className="cli-chat-opt-label">{o.label}</span>
                        {o.description && <span className="cli-chat-opt-desc">{o.description}</span>}
                      </span>
                    </Button>
                  )
                })}
              </div>
              <div className="mt-2 flex gap-1.5">
                <Input
                  className={INPUT}
                  value={other[i] ?? ''}
                  placeholder={t('ask.otherPlaceholder')}
                  onChange={(e) => {
                    setOther({ ...other, [i]: e.target.value })
                    if (!question.multiSelect) setPicked({ ...picked, [i]: [] })
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      send(answers)
                    }
                  }}
                />
              </div>
            </div>
          ))}
        </CardContent>
        <CardFooter>
          {(qs.length > 1 || qs.some((x) => x.multiSelect) || Object.values(other).some((v) => v.trim())) && (
            <Button size="sm" variant="primary" disabled={!answers} onClick={() => send(answers)}>
              {t('ask.send')}
            </Button>
          )}
          {/* Dismissing is not refusing and not an error: the agent is told the
              person cancelled, and the call shows as cancelled. */}
          <Button size="sm" variant="ghost" onClick={() => window.api.cliChat.answer(chatKey, q.id, 'cancel')}>
            {t('ask.cancel')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              window.api.cliChat.question(chatKey, q.id, null)
              onTerminal()
            }}
          >
            <SquareTerminal size={12} /> {t('clichat.perm.terminal')}
          </Button>
        </CardFooter>
      </Card>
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
export function BlockedNotice({ blocked, onTerminal }: { blocked: string; onTerminal: () => void }): JSX.Element {
  const t = useT()
  return (
    <div className="cli-chat-blocked">
      <span>{t(`clichat.blocked.${blocked}`)}</span>
      <Button size="sm" onClick={onTerminal}>
        <SquareTerminal size={13} /> {t('clichat.showTerminal')}
      </Button>
    </div>
  )
}
