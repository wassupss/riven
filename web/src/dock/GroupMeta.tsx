import type { IDockviewHeaderActionsProps } from 'dockview-react'
import { Folder } from 'lucide-react'
import { widForApi } from './registry'
import { pathOf } from '../state/session'
import { lastTwo } from '../lib/rootLabel'

// The right end of a group's head: the folder its active pane runs in. Only panes
// that run somewhere (a terminal, a chat) show it; the tab already carries the name
// and the close, so this is the one thing the head still had to say.
export default function GroupMeta({ activePanel, containerApi }: IDockviewHeaderActionsProps): JSX.Element | null {
  const id = activePanel?.id ?? ''
  if (!id.startsWith('term-') && !id.startsWith('chat-') && !id.startsWith('clichat-')) return null
  const wid = widForApi(containerApi)
  const path = (activePanel?.params as { root?: string } | undefined)?.root ?? (wid ? pathOf(wid) : '')
  if (!path) return null
  return (
    <div className="group-meta" title={path}>
      <Folder size={11} aria-hidden />
      <span>{lastTwo(path)}</span>
    </div>
  )
}
