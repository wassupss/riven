import { useAgentGroups } from './agentGroups'
import { useSession, rootsOfWid } from './session'
import { rootOfPane } from './roster'
import { teamContext } from './teamContext'

// Keeps every team member's CLI told about its team (see teamContext). One
// subscription for the window: when a roster, a goal or a task changes, the
// panes whose text changed are sent the new one, and a pane that left its team
// is cleared.

const sent = new Map<string, string>()

function sync(): void {
  const { byWorkspace } = useAgentGroups.getState()
  const sessions = useSession.getState().sessions
  const now = new Map<string, string>()
  for (const [ws, groups] of Object.entries(byWorkspace)) {
    const roots = rootsOfWid(ws, sessions)
    // A folder is worth saying only where there is more than one.
    const folderOf = (key: string): string | null => (roots.length > 1 ? (rootOfPane(key) ?? roots[0]) : null)
    for (const g of groups)
      for (const m of g.members) {
        // Only a chat's CLI takes context; a terminal's is asked like anyone else.
        if (m.chatKey.startsWith('term-')) continue
        const text = teamContext(g, m.chatKey, folderOf)
        if (text) now.set(m.chatKey, text)
      }
  }
  const api = window.api.cliChat as { context?: (key: string, text: string | null) => void }
  if (typeof api.context !== 'function') return // an older preload
  for (const [key, text] of now) if (sent.get(key) !== text) api.context(key, text)
  for (const key of sent.keys()) if (!now.has(key)) api.context(key, null)
  sent.clear()
  for (const [k, v] of now) sent.set(k, v)
}

let timer: ReturnType<typeof setTimeout> | null = null
const schedule = (): void => {
  if (timer) return
  timer = setTimeout(() => {
    timer = null
    sync()
  }, 150)
}

/** Call once at startup. */
export function startTeamSync(): () => void {
  const offGroups = useAgentGroups.subscribe(schedule)
  // Roots decide whether folders are named; a layout change can move a pane's root.
  const offSession = useSession.subscribe((s, p) => {
    if (s.sessions !== p.sessions) schedule()
  })
  schedule()
  return () => {
    offGroups()
    offSession()
    if (timer) clearTimeout(timer)
    timer = null
  }
}
