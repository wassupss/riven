import { useEffect, useState } from 'react'
import { useAskUser } from '../state/askUser'
import { useT } from '../i18n'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'

// Arrow keys move the highlighted option, wrapping at both ends. Returns the new
// index, or null for a key this list does not handle.
export function moveSelection(key: string, sel: number, count: number): number | null {
  if (key === 'ArrowDown') return (sel + 1) % count
  if (key === 'ArrowUp') return (sel - 1 + count) % count
  return null
}

// The in-app confirm prompt's UI: an arrow-selectable option list (native chat's
// choice card). Enter/click picks, Esc dismisses. Only the current request shows.
export default function AskUserModal(): JSX.Element | null {
  // Only questions with no owning chat pane use this modal; a pane-bound question
  // renders inline in that conversation (see AskInline).
  const current = useAskUser((s) => s.pending.find((r) => !r.chatKey) ?? null)
  const answerFn = useAskUser((s) => s.answer)
  const cancelFn = useAskUser((s) => s.cancel)
  const dismissFn = useAskUser((s) => s.dismiss)
  const t = useT()
  const [sel, setSel] = useState(0)

  // Reset the highlighted row whenever a new question appears.
  useEffect(() => {
    setSel(0)
  }, [current?.id])

  if (!current) return null
  const { question, options } = current

  // Escape and an overlay press both come through onOpenChange. The agent gave up
  // first (expired), so the question stays visible but answers are no longer offered;
  // closing it then only dismisses it.
  const onOpenChange = (open: boolean): void => {
    if (open) return
    if (current.expired) dismissFn(current.id)
    else cancelFn(current.id)
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent
        // A new question is a new dialog: the content remounts, so its focus lands on it.
        key={current.id}
        className="w-[min(460px,90vw)] p-4"
        // Radix focuses the first option on open (the highlighted one), so the arrow
        // keys work at once. Enter is cancelled on keydown so it cannot also click it.
        onKeyDown={(e) => {
          if (current.expired) return
          const next = moveSelection(e.key, sel, options.length)
          if (next !== null) {
            e.preventDefault()
            setSel(next)
          } else if (e.key === 'Enter') {
            e.preventDefault()
            answerFn(current.id, options[sel])
          }
        }}
      >
        <DialogTitle asChild>
          <div className="mb-3 whitespace-pre-wrap text-[length:var(--text-md)] text-[var(--fg)]">{question}</div>
        </DialogTitle>
        {current.expired ? (
          <div className="flex items-center justify-between gap-2">
            <span className="text-[length:var(--text-xs)] text-[var(--fg-dim)]">{t('ask.expired')}</span>
            <Button size="sm" onClick={() => dismissFn(current.id)}>
              {t('common.close')}
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            {options.map((opt, i) => (
              <button
                key={i}
                // The highlighted row is the one current state here: the accent wash.
                className={cn(
                  'w-full rounded-[var(--radius-sm)] border px-2.5 py-2 text-left text-[length:var(--text-sm)] text-[var(--fg)] transition-colors',
                  i === sel
                    ? 'border-[var(--accent-border)] bg-[var(--accent-muted)]'
                    : 'border-transparent bg-[var(--bg-3)] hover:bg-[var(--hover)]'
                )}
                onMouseEnter={() => setSel(i)}
                onClick={() => answerFn(current.id, opt)}
              >
                {opt}
              </button>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
