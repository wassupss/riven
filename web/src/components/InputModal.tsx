import { useEffect, useRef, useState } from 'react'
import { useHost } from '../lib/hostWindow'
import { useT } from '../i18n'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'

export default function InputModal({
  title,
  initial = '',
  placeholder,
  onSubmit,
  onCancel
}: {
  title: string
  initial?: string
  placeholder?: string
  onSubmit: (value: string) => void
  onCancel: () => void
}): JSX.Element {
  const t = useT()
  const host = useHost() // a popped-out panel's window, not always main's
  const [value, setValue] = useState(initial)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  const submit = (): void => {
    const v = value.trim()
    if (v) onSubmit(v)
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onCancel()}>
      <DialogContent container={host.doc.body} className="input-modal">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <div className="input-modal-body">
          <input
            ref={inputRef}
            className="url-input"
            value={value}
            placeholder={placeholder}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submit()
            }}
          />
          <div className="input-modal-actions">
            <Button size="sm" onClick={onCancel}>
              {t('common.cancel')}
            </Button>
            <Button size="sm" variant="primary" onClick={submit}>
              {t('common.confirm')}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
