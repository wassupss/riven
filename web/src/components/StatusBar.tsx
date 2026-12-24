import { due, useReminders } from '../state/reminders'
import { floatStatus } from '../lib/personalAssistant'
import { useRoster } from '../state/roster'
import { StatusIcon } from './ui/status-icon'
import { useEffect, useRef, useState } from 'react'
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
      <FloatLauncher />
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

type Position = { x: number; y: number }
const launcherKey = 'riven.float.position'
function clampPosition({ x, y }: Position): Position {
  return { x: Math.max(0, Math.min(x, innerWidth - 40)), y: Math.max(0, Math.min(y, innerHeight - 40)) }
}

function FloatLauncher(): JSX.Element {
  const t = useT()
  const global = useUI((s) => s.floatShortcut)
  const collapsed = useUI((s) => s.floatCollapsed)
  const count = useReminders((s) => s.items.filter(due).length)
  const [pos, setPos] = useState<Position | null>(() => {
    try {
      const p = JSON.parse(localStorage.getItem(launcherKey) || 'null')
      return Number.isFinite(p?.x) && Number.isFinite(p?.y) ? clampPosition(p) : null
    } catch { return null }
  })
  const start = useRef<Position | null>(null)
  const moved = useRef(false)
  const status = useRoster(({ live }) => floatStatus(live))
  useEffect(() => {
    const resize = (): void => setPos((p) => p && clampPosition(p))
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  const reset = (): void => {
    localStorage.removeItem(launcherKey)
    setPos(null)
  }
  return (
    <Button size="sm" variant={pos || collapsed ? 'default' : 'ghost'}
      aria-label={t('assistant.title')}
      className={pos || collapsed ? 'fixed right-4 bottom-10 z-40 size-10 rounded-full p-0 shadow-[var(--elevation-float)]' : 'relative status-item click h-5 px-1 text-[var(--fg-dim)]'}
      style={pos ? { left: pos.x, top: pos.y } : undefined}
      title={`${t('assistant.title')}  ${chordLabel(keymap.binding('assistant.toggle'))}${global ? '  /  ⌘⌥A' : ''}\n${t('float.move')}`}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.currentTarget.setPointerCapture(e.pointerId)
        start.current = { x: e.clientX, y: e.clientY }
        moved.current = false
      }}
      onPointerMove={(e) => {
        const from = start.current
        if (!from || !e.buttons || (!moved.current && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 5)) return
        moved.current = true
        setPos(clampPosition({ x: e.clientX - 20, y: e.clientY - 20 }))
      }}
      onLostPointerCapture={() => {
        start.current = null
        if (moved.current && pos) localStorage.setItem(launcherKey, JSON.stringify(pos))
      }}
      onContextMenu={(e) => { e.preventDefault(); reset() }}
      onClick={(e) => { if (!moved.current || !e.detail) {
        if (count && !useUI.getState().assistantOpen) useUI.setState({ floatTab: 'schedule' })
        useUI.getState().toggleAssistant()
      } }}>
      {status === 'idle' ? <Sparkles size={pos || collapsed ? 18 : 14} /> : <StatusIcon kind={status} size={14} />}
      {count > 0 && <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-[var(--warning)] px-1 text-center text-[10px] leading-4 text-[var(--bg)]">{count}</span>}
    </Button>
  )
}
