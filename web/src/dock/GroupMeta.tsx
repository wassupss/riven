import type { IDockviewHeaderActionsProps } from 'dockview-react'
import { Folder } from 'lucide-react'
import { widForApi } from './registry'
import { pathOf, rootsOfWid, useSession } from '../state/session'
import { lastTwo } from '../lib/rootLabel'

// The right end of a group's head: the folder its active pane runs in. Only panes
// that run somewhere (a terminal, a chat) show it; the tab already carries the name
// and the close, so this is the one thing the head still had to say.
//
// In a workspace of several roots the folder is on the tab itself, as a badge
// (RivenTab): there every pane has to say which root it is in, not just the one in
// front. So this line is for a single root only.
export default function GroupMeta({ activePanel, containerApi }: IDockviewHeaderActionsProps): JSX.Element | null {
  const wid = widForApi(containerApi)
  const roots = useSession((s) => (wid ? rootsOfWid(wid, s.sessions).join('\n') : ''))
  const id = activePanel?.id ?? ''
  if (!id.startsWith('term-') && !id.startsWith('chat-') && !id.startsWith('clichat-')) return null
  const path = (activePanel?.params as { root?: string } | undefined)?.root ?? (wid ? pathOf(wid) : '')
  if (!path) return null
  if (roots.includes('\n')) return null
  return (
    <div className="group-meta" title={path}>
      <Folder size={11} aria-hidden />
      <span>{lastTwo(path)}</span>
    </div>
  )
}
