import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { useConfirmDialog } from '../state/confirmDialog'

// The confirmation dialog: the question with its detail (the SQL, for a write),
// the affirmative option first, and Esc or an outside click as the cancel.
export default function ConfirmDialog(): JSX.Element | null {
  const current = useConfirmDialog((s) => s.pending[0] ?? null)
  const answer = useConfirmDialog((s) => s.answer)
  if (!current) return null
  const [yes, ...rest] = current.options
  const cancel = current.options[current.options.length - 1]
  return (
    <Dialog open onOpenChange={(open) => !open && answer(current.id, cancel)}>
      <DialogContent key={current.id} className="w-[min(560px,92vw)] p-5" dismissible>
        <DialogHeader>
          <DialogTitle>{current.title}</DialogTitle>
          <DialogDescription asChild>
            <pre className="mt-3 max-h-[46vh] overflow-auto whitespace-pre-wrap break-words rounded-[var(--radius-md)] bg-[var(--bg)] p-3 font-[family-name:var(--font-mono)] text-[length:var(--text-xs)] text-[var(--fg)]">
              {current.body}
            </pre>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="mt-4 flex justify-end gap-2">
          {rest.length > 0 && (
            <Button variant="ghost" onClick={() => answer(current.id, cancel)}>
              {cancel}
            </Button>
          )}
          <Button variant="primary" onClick={() => answer(current.id, yes)}>
            {yes}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
