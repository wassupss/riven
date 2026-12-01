import { useEffect, useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { FolderOpen, Layers, GitBranch, GitFork, X, Plus, ChevronLeft } from 'lucide-react'
import { useSession, pathOf } from '../state/session'
import { lastTwo } from '../lib/rootLabel'
import { useT } from '../i18n'

// The folder above a path ("/a/b" -> "/a").
const parentOf = (p: string): string => p.replace(/\/+$/, '').split('/').slice(0, -1).join('/')
const baseOf = (p: string): string => p.replace(/\/+$/, '').split('/').pop() || p

// Adding a workspace. One folder opens it as it always did. Several folders make one
// workspace (a group) whose root folders are used together, and a folder that is a
// repo can get a new worktree, which joins the group as its own root.
export default function AddWorkspaceDialog({ open, onClose }: { open: boolean; onClose: () => void }): JSX.Element {
  const t = useT()
  const [step, setStep] = useState<'choose' | 'many' | 'clone'>('choose')
  // Cloning a repo: its url, the folder it goes into, and the name of its new folder.
  const [clone, setClone] = useState({ url: '', parent: '', name: '', busy: false, error: null as string | null })
  const [folders, setFolders] = useState<string[]>([])
  const [repos, setRepos] = useState<Record<string, boolean>>({})
  const [name, setName] = useState('')
  // The folder whose worktree form is open, with the branch typed so far.
  const [wt, setWt] = useState<{ folder: string; branch: string; busy: boolean; error: string | null } | null>(null)

  useEffect(() => {
    if (!open) {
      setStep('choose')
      setFolders([])
      setRepos({})
      setName('')
      setWt(null)
    }
  }, [open])

  const close = (): void => onClose()

  // Cloning: the repo's name comes from its url ("…/riven.git" is "riven").
  const nameFromUrl = (u: string): string => u.trim().replace(/\/+$/, '').split(/[/:]/).pop()?.replace(/\.git$/, '') ?? ''
  const pickParent = async (): Promise<void> => {
    const picked = await window.api.workspace.pickFolder()
    if (picked) setClone((c) => ({ ...c, parent: picked, error: null }))
  }
  // Clones the repo into the chosen folder, then opens it as a workspace.
  const runClone = async (): Promise<void> => {
    const name = (clone.name || nameFromUrl(clone.url)).trim()
    if (!clone.url.trim() || !clone.parent || !name) return
    const dest = `${clone.parent}/${name}`
    setClone((c) => ({ ...c, busy: true, error: null }))
    const res = await window.api.git.clone(clone.url.trim(), dest)
    if (!res.ok) {
      setClone((c) => ({ ...c, busy: false, error: res.error ?? t('addws.cloneFailed') }))
      return
    }
    useSession.getState().openWorkspace(res.path ?? dest, false)
    close()
  }

  // One folder: open it, as a workspace always was.
  const pickOne = async (): Promise<void> => {
    const picked = await window.api.workspace.pickFolder()
    if (!picked) return
    const alreadyOpen = useSession.getState().openWorkspaces.some((w) => pathOf(w) === picked)
    useSession.getState().openWorkspace(picked, alreadyOpen)
    close()
  }

  // Adds a folder to the list, and notes whether it is a git repo (for its worktree action).
  const addFolderPath = (p: string): void => {
    if (folders.includes(p)) return
    setFolders((fs) => [...fs, p])
    window.api.git
      .status(p)
      .then((st) => setRepos((r) => ({ ...r, [p]: st.isRepo })))
      .catch(() => setRepos((r) => ({ ...r, [p]: false })))
  }
  const pickFolder = async (): Promise<void> => {
    const picked = await window.api.workspace.pickFolder()
    if (picked) addFolderPath(picked)
  }

  // A new checkout on a new branch, next to its repo. It joins the list as a folder.
  const createWorktree = async (): Promise<void> => {
    if (!wt) return
    const branch = wt.branch.trim()
    if (!branch) return
    const path = `${parentOf(wt.folder)}/${baseOf(wt.folder)}-${branch.replace(/[\\/\s]+/g, '-')}`
    setWt({ ...wt, busy: true, error: null })
    const res = await window.api.git.worktreeCreate(wt.folder, branch, path)
    if (res.ok) {
      addFolderPath(res.path ?? path)
      setWt(null)
    } else {
      setWt({ ...wt, busy: false, error: res.error ?? t('addws.wtFailed') })
    }
  }

  // Several folders: the first opens the workspace, the rest are its roots.
  const create = (): void => {
    const [first, ...rest] = folders
    if (!first) return
    const alreadyOpen = useSession.getState().openWorkspaces.some((w) => pathOf(w) === first)
    useSession.getState().openWorkspace(first, alreadyOpen)
    const wid = useSession.getState().activeWorkspace
    if (wid) {
      for (const r of rest) useSession.getState().addRoot(wid, r)
      if (name.trim()) useSession.getState().renameWorkspace(wid, name.trim())
    }
    close()
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="addws w-[min(520px,92vw)] p-5" dismissible>
        <DialogHeader>
          <DialogTitle>{t('addws.title')}</DialogTitle>
          <DialogDescription>{step === 'choose' ? t('addws.chooseHint') : t('addws.manyHint')}</DialogDescription>
        </DialogHeader>

        {step === 'choose' ? (
          <div className="addws-choices addws-choices-3">
            <button className="addws-choice" onClick={pickOne}>
              <span className="addws-choice-icon">
                <FolderOpen size={16} />
              </span>
              <span className="addws-choice-name">{t('addws.one')}</span>
              <span className="addws-choice-desc">{t('addws.oneDesc')}</span>
            </button>
            <button className="addws-choice" onClick={() => setStep('many')}>
              <span className="addws-choice-icon">
                <Layers size={16} />
              </span>
              <span className="addws-choice-name">{t('addws.many')}</span>
              <span className="addws-choice-desc">{t('addws.manyDesc')}</span>
            </button>
            <button className="addws-choice" onClick={() => setStep('clone')}>
              <span className="addws-choice-icon">
                <GitFork size={16} />
              </span>
              <span className="addws-choice-name">{t('addws.clone')}</span>
              <span className="addws-choice-desc">{t('addws.cloneDesc')}</span>
            </button>
          </div>
        ) : step === 'clone' ? (
          <div className="addws-body">
            <label className="addws-field">
              <span className="addws-label">{t('addws.cloneUrl')}</span>
              <input
                className="addws-input"
                autoFocus
                value={clone.url}
                placeholder="https://github.com/owner/repo.git"
                onChange={(e) => setClone({ ...clone, url: e.target.value, error: null })}
              />
            </label>
            <div className="addws-field">
              <span className="addws-label">{t('addws.cloneParent')}</span>
              <button className="addws-add" onClick={pickParent} title={clone.parent}>
                {clone.parent ? lastTwo(clone.parent) : t('addws.pickFolder')}
              </button>
            </div>
            <label className="addws-field">
              <span className="addws-label">{t('addws.cloneName')}</span>
              <input
                className="addws-input"
                value={clone.name}
                placeholder={nameFromUrl(clone.url) || t('addws.cloneNamePlaceholder')}
                onChange={(e) => setClone({ ...clone, name: e.target.value, error: null })}
              />
            </label>
            {clone.error && <div className="addws-wt-error">{clone.error}</div>}
          </div>
        ) : (
          <div className="addws-body">
            <label className="addws-field">
              <span className="addws-label">{t('addws.name')}</span>
              <input
                className="addws-input"
                value={name}
                placeholder={folders[0] ? baseOf(folders[0]) : t('addws.namePlaceholder')}
                onChange={(e) => setName(e.target.value)}
              />
            </label>

            <div className="addws-label">{t('addws.folders', { n: folders.length })}</div>
            <div className="addws-list">
              {folders.map((f) => (
                <div key={f} className="addws-row">
                  <div className="addws-row-main">
                    <span className="addws-row-name">{lastTwo(f)}</span>
                    <span className="addws-row-path" title={f}>
                      {f}
                    </span>
                  </div>
                  {repos[f] && (
                    <button
                      className="addws-icon-btn"
                      title={t('addws.worktree')}
                      aria-label={t('addws.worktree')}
                      onClick={() => setWt({ folder: f, branch: '', busy: false, error: null })}
                    >
                      <GitBranch size={13} />
                    </button>
                  )}
                  <button
                    className="addws-icon-btn"
                    title={t('addws.remove')}
                    aria-label={t('addws.remove')}
                    onClick={() => setFolders(folders.filter((x) => x !== f))}
                  >
                    <X size={13} />
                  </button>
                  {wt?.folder === f && (
                    <div className="addws-wt">
                      <input
                        className="addws-input"
                        autoFocus
                        value={wt.branch}
                        placeholder={t('addws.branchPlaceholder')}
                        onChange={(e) => setWt({ ...wt, branch: e.target.value, error: null })}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void createWorktree()
                          if (e.key === 'Escape') setWt(null)
                        }}
                      />
                      <div className="addws-wt-path">
                        {wt.branch.trim()
                          ? `${parentOf(f)}/${baseOf(f)}-${wt.branch.trim().replace(/[\\/\s]+/g, '-')}`
                          : t('addws.wtHint')}
                      </div>
                      {wt.error && <div className="addws-wt-error">{wt.error}</div>}
                      <div className="addws-wt-actions">
                        <Button size="sm" onClick={() => setWt(null)}>
                          {t('common.cancel')}
                        </Button>
                        <Button size="sm" variant="primary" disabled={!wt.branch.trim() || wt.busy} onClick={createWorktree}>
                          {t('addws.createWorktree')}
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
              <button className="addws-add" onClick={pickFolder}>
                <Plus size={13} />
                {t('addws.addFolder')}
              </button>
            </div>
          </div>
        )}

        <DialogFooter>
          {step === 'clone' && (
            <>
              <Button size="sm" variant="ghost" onClick={() => setStep('choose')}>
                <ChevronLeft size={13} />
                {t('addws.back')}
              </Button>
              <Button
                size="sm"
                variant="primary"
                disabled={!clone.url.trim() || !clone.parent || clone.busy}
                onClick={runClone}
              >
                {clone.busy ? t('addws.cloning') : t('addws.cloneRun')}
              </Button>
            </>
          )}
          {step === 'many' && (
            <>
              <Button size="sm" variant="ghost" onClick={() => setStep('choose')}>
                <ChevronLeft size={13} />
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
