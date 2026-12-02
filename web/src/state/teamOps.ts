import { useAgentGroups, type GroupMember, type AgentGroup } from './agentGroups'
import { useSession, loadPaneState, rootsOfWid } from './session'
import { rosterFor, rootOfPane } from './roster'
import { addChat } from '../dock/registry'
import { TEAM_COLOR_COUNT } from '../lib/teamColor'

// Making and changing a team. A team is made FROM panes: each pane keeps its
// conversation, its CLI and its folder, and the team adds a name, a colour and
// who leads.

export interface OpenPane {
  id: string
  title: string
  cli: string
  folder: string
  terminal: boolean
  /** The team it is already on, if any. */
  team?: string
}

/** A folder's short name: what a chip can hold. */
export const folderName = (p: string): string => p.replace(/\/+$/, '').split('/').pop() || p

/** Every open agent pane of a workspace: chats, and terminals running a CLI. */
export function openAgentPanes(ws: string): OpenPane[] {
  const roots = rootsOfWid(ws, useSession.getState().sessions)
  const teamOf = new Map<string, string>()
  for (const g of useAgentGroups.getState().byWorkspace[ws] ?? []) for (const m of g.members) teamOf.set(m.chatKey, g.group)
  return rosterFor(ws)
    .filter((e) => e.kind === 'chat' || e.agent)
    .map((e) => ({
      id: e.id,
      title: e.title,
      cli: e.kind === 'chat' ? (loadPaneState(ws, e.id).cli === 'codex' ? 'codex' : 'claude') : (e.agent ?? 'cli'),
      folder: rootOfPane(e.id) ?? roots[0],
      terminal: e.kind === 'terminal',
      ...(teamOf.has(e.id) ? { team: teamOf.get(e.id) } : {})
    }))
}

const memberOf = (p: OpenPane, primary: string, parent: number | null): GroupMember => ({
  name: p.title.split(' · ')[0].slice(0, 24),
  persona: null,
  cli: p.cli === 'codex' ? 'codex' : 'claude',
  model: 'default',
  parent,
  chatKey: p.id,
  root: p.folder === primary ? null : p.folder
})

/** A new Claude chat in one root folder, named after it, ready to join a team. */
export function spawnInRoot(ws: string, root: string): OpenPane {
  const title = folderName(root)
  const id = addChat(undefined, 'right', undefined, undefined, title, true, undefined, undefined, ws, 'claude', root)
  return { id, title, cli: 'claude', folder: root, terminal: false }
}

/** Tie panes into a new team; the lead goes first. Returns the team's name. */
export function bindTeam(ws: string, name: string, panes: OpenPane[], leadId: string): string {
  const st = useAgentGroups.getState()
  const groups = st.byWorkspace[ws] ?? []
  const primary = rootsOfWid(ws, useSession.getState().sessions)[0]
  const base = name.trim() || '팀'
  let group = base
  // A second team of the same name must not replace the first.
  for (let n = 2; groups.some((g) => g.group === group); n++) group = `${base} ${n}`
  const lead = panes.find((p) => p.id === leadId) ?? panes[0]
  const ordered = [lead, ...panes.filter((p) => p.id !== lead.id)]
  st.createGroup(
    ws,
    group,
    ordered.map((p, i) => memberOf(p, primary, i === 0 ? null : 0))
  )
  st.patchGroup(ws, group, { color: nextTeamColor(groups) })
  return group
}

/** Put more panes on an existing team, under its lead. */
export function addToTeam(ws: string, group: string, panes: OpenPane[]): void {
  const st = useAgentGroups.getState()
  const primary = rootsOfWid(ws, useSession.getState().sessions)[0]
  const on = new Set(st.byWorkspace[ws]?.find((g) => g.group === group)?.members.map((m) => m.chatKey))
  for (const p of panes) if (!on.has(p.id)) st.addMember(ws, group, memberOf(p, primary, 0))
}

/** Take a pane off its team. A team of one is no team: the last two go together. */
export function leaveTeam(ws: string, chatKey: string): void {
  const st = useAgentGroups.getState()
  const g = st.byWorkspace[ws]?.find((x) => x.members.some((m) => m.chatKey === chatKey))
  if (!g) return
  if (g.members.length <= 2) st.deleteGroup(ws, g.group)
  else st.removeMember(ws, g.group, chatKey)
}

/** The first colour no team here is using yet. */
export function nextTeamColor(groups: AgentGroup[]): number {
  const used = new Set(groups.map((g) => g.color ?? 0))
  let color = 0
  while (used.has(color) && color < TEAM_COLOR_COUNT - 1) color++
  return color
}
