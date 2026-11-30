import { useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { useSession, pathOf } from '../state/session'
import { lastTwo } from '../lib/rootLabel'
import { useT } from '../i18n'

// Adding a workspace. One folder opens it the way it always did. Several folders make
// one workspace (a group) whose root folders are used together; it takes a name.
export default function AddWorkspaceDialog({ open, onClose }: { open: boolean; onClose: () => void }): JSX.Element {
  const t = useT()
  const [step, setStep] = useState<'choose' | 'many'>('choose')
  const [folders, setFolders] = useState<string[]>([])
  const [name, setName] = useState('')

  const reset = (): void => {
    setStep('choose')
    setFolders([])
    setName('')
  }
  const close = (): void => {
    reset()
    onClose()
  }

  // One folder: open it, as a workspace always was.
  const pickOne = async (): Promise<void> => {
    const picked = await window.api.workspace.pickFolder()
    if (!picked) return
    const alreadyOpen = useSession.getState().openWorkspaces.some((w) => pathOf(w) === picked)
    useSession.getState().openWorkspace(picked, alreadyOpen)
    close()
  }

  const addFolder = async (): Promise<void> => {
    const picked = await window.api.workspace.pickFolder()
    if (picked && !folders.includes(picked)) setFolders([...folders, picked])
  }

  // Several folders: the first opens the workspace, the rest are its roots.
  const create = (): void => {
    const [first, ...rest] = folders
    if (!first) return
    const alreadyOpen = useSession.getState().openWorkspaces.some((w) => pathOf(w) === first)
    const store = useSession.getState()
    store.openWorkspace(first, alreadyOpen)
    const wid = useSession.getState().activeWorkspace
    if (wid) {
      for (const r of rest) useSession.getState().addRoot(wid, r)
      if (name.trim()) useSession.getState().renameWorkspace(wid, name.trim())
    }
    close()
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="w-[min(480px,92vw)] p-5" dismissible>
        <DialogHeader>
          <DialogTitle>{t('addws.title')}</DialogTitle>
          <DialogDescription>{step === 'choose' ? t('addws.chooseHint') : t('addws.manyHint')}</DialogDescription>
        </DialogHeader>

        {step === 'choose' ? (
          <div className="addws-choices">
            <button className="addws-choice" onClick={pickOne}>
              <span className="addws-choice-name">{t('addws.one')}</span>
              <span className="addws-choice-desc">{t('addws.oneDesc')}</span>
            </button>
            <button className="addws-choice" onClick={() => setStep('many')}>
              <span className="addws-choice-name">{t('addws.many')}</span>
              <span className="addws-choice-desc">{t('addws.manyDesc')}</span>
            </button>
          </div>
        ) : (
          <div className="addws-many">
            <input
              className="addws-name"
              value={name}
              placeholder={folders[0] ? lastTwo(folders[0]).split('/').pop() : t('addws.name')}
              onChange={(e) => setName(e.target.value)}
              aria-label={t('addws.name')}
            />
            <div className="addws-folders">
              {folders.map((f) => (
                <div key={f} className="addws-folder" title={f}>
                  <span className="addws-folder-path">{lastTwo(f)}</span>
                  <button
                    className="addws-folder-remove"
                    aria-label={t('addws.remove')}
                    onClick={() => setFolders(folders.filter((x) => x !== f))}
                  >
                    ×
                  </button>
                </div>
              ))}
              <Button size="sm" onClick={addFolder}>
                {t('addws.addFolder')}
              </Button>
            </div>
          </div>
        )}

        <DialogFooter>
          {step === 'many' && (
            <>
              <Button size="sm" onClick={() => setStep('choose')}>
                {t('addws.back')}
              </Button>
              <Button size="sm" variant="primary" disabled={folders.length < 2} onClick={create}>
                {t('addws.create')}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
