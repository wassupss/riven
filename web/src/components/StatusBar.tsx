import { useEffect, useState } from 'react'
import { useSession, pathOf } from '../state/session'
import { useUI } from '../state/ui'
import { useUpdate } from '../state/update'
import { useT } from '../i18n'
import { Button } from './ui/Controls'
import { chordLabel, keymap } from '../keybindings/keys'
import UsageWidget from './UsageWidget'
import { FolderOpen, GitBranch, ArrowDownToLine, Sparkles } from 'lucide-react'

interface Info {
  repoName: string
  branch: string | null
  isRepo: boolean
}

export default function StatusBar(): JSX.Element {
  const t = useT()
  const folder = useSession((s) => s.activeWorkspace)
  const openSettings = useUI((s) => s.openSettings)
  // Scoped to the workspace on screen. This counted EVERY workspace's edits, so
  // the pill in one project reported files an agent had touched in another.
  const updateReady = useUpdate((s) => s.status.state === 'downloaded')
  const [info, setInfo] = useState<Info | null>(null)

  useEffect(() => {
    if (!folder) {
      setInfo(null)
      return
    }
    let cancelled = false
    const refresh = (): void => {
      window.api.git.info(pathOf(folder)).then((i) => {
        if (!cancelled) setInfo(i)
      })
    }
    refresh()
    window.api.git.watch(pathOf(folder))
    const off = window.api.git.onChanged(refresh)
    return () => {
      cancelled = true
      off()
    }
  }, [folder])

  return (
    <div className="status-bar">
      {folder ? (
        <>
          {/* The folder's name is already the top bar's title, so only what the
              top bar lacks lives here: the branch and whether it is a repo. */}
          {info?.isRepo && (
            <span className="status-item branch" title={t('status.branch')}>
              <GitBranch size={13} /> {info.branch}
            </span>
          )}
          {info && !info.isRepo && <span className="status-item dim">{t('status.notGit')}</span>}
        </>
      ) : (
        <span className="status-item dim">
          <FolderOpen size={13} /> {t('status.noFolder')}
        </span>
      )}
      {/* Usage lives down here, next to where the work is, rather than in the
          header: glancing at it mid-task is the whole point. */}
      <UsageWidget />
      <span className="status-spacer" />
      <Button size="sm" variant="ghost" className="status-item click h-5 px-1 text-[length:var(--text-xs)] text-[var(--fg-dim)]"
        title={`${t('assistant.title')}  ${chordLabel(keymap.binding('assistant.toggle'))}`}
        onClick={() => useUI.getState().toggleAssistant()}>
        <Sparkles size={13} /> {t('assistant.title')}
      </Button>
      {updateReady && (
        <span
          className="status-item click update-pill"
          title={t('status.updateReady')}
          onClick={() => openSettings('about')}
        >
          <ArrowDownToLine size={13} /> {t('status.updateReady')}
        </span>
      )}
    </div>
  )
}
