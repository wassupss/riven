import { useEffect, useRef } from 'react'
import { useHost } from '../lib/hostWindow'
import * as monaco from 'monaco-editor'
import { languageForPath } from '../editor/EditorPane'
import { editorTheme } from '../editor/highlight'
import { useT } from '../i18n'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'

export default function DiffModal({
  path,
  original,
  modified,
  onClose
}: {
  path: string
  original: string
  modified: string
  onClose: () => void
}): JSX.Element {
  const t = useT()
  const host = useHost() // a popped-out panel's window, not always main's
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const lang = languageForPath(path)
    const diff = monaco.editor.createDiffEditor(ref.current!, {
      theme: editorTheme(),
      readOnly: true,
      automaticLayout: true,
      renderSideBySide: true,
      fontSize: 12,
      minimap: { enabled: false }
    })
    const o = monaco.editor.createModel(original, lang)
    const m = monaco.editor.createModel(modified, lang)
    diff.setModel({ original: o, modified: m })
    return () => {
      diff.dispose()
      o.dispose()
      m.dispose()
    }
  }, [path, original, modified])

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent container={host.doc.body} className="diff-modal">
        <DialogHeader>
          <DialogTitle>{t('diff.title', { name: path.split('/').pop() ?? '' })}</DialogTitle>
          <Button size="sm" onClick={onClose}>
            {t('common.close')}
          </Button>
        </DialogHeader>
        <div className="diff-body" ref={ref} />
      </DialogContent>
    </Dialog>
  )
}
