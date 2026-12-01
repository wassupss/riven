import type { IDockviewHeaderActionsProps } from 'dockview-react'
import { Folder } from 'lucide-react'
import { widForApi } from './registry'
import { pathOf, rootsOfWid, useSession } from '../state/session'
import { lastTwo } from '../lib/rootLabel'

const base = (p: string): string => p.replace(/\/+$/, '').split('/').pop() || p

// The right end of a group's head: the folder its active pane runs in. Only panes
// that run somewhere (a terminal, a chat) show it; the tab already carries the name
// and the close, so this is the one thing the head still had to say.
//
// In a workspace of several roots the folder is the answer to "which one is this
// pane in", asked every time two panes sit side by side: there it is a badge with
// the root's own name. With one root it says what the top bar already says, so it
// stays a quiet line of text.
export default function GroupMeta({ activePanel, containerApi }: IDockviewHeaderActionsProps): JSX.Element | null {
  const wid = widForApi(containerApi)
  const roots = useSession((s) => (wid ? rootsOfWid(wid, s.sessions).join('\n') : ''))
  const id = activePanel?.id ?? ''
  if (!id.startsWith('term-') && !id.startsWith('chat-') && !id.startsWith('clichat-')) return null
  const path = (activePanel?.params as { root?: string } | undefined)?.root ?? (wid ? pathOf(wid) : '')
  if (!path) return null
  const all = roots ? roots.split('\n') : []
  if (all.length > 1) {
    // Two roots of the same name (a repo and its worktree) are told apart by their parent.
    const twin = all.some((r) => r !== path && base(r) === base(path))
    return (
      <div className="group-meta" title={path}>
        <span className="group-root-badge">
          <Folder size={10} aria-hidden />
          <span>{twin ? lastTwo(path) : base(path)}</span>
        </span>
      </div>
    )
  }
  return (
    <div className="group-meta" title={path}>
      <Folder size={11} aria-hidden />
      <span>{lastTwo(path)}</span>
    </div>
  )
}
