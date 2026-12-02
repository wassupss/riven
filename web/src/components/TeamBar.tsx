import { AtSign } from 'lucide-react'
import { useAgentGroups } from '../state/agentGroups'
import { useRoster, rosterFor, rootOfPane } from '../state/roster'
import { useAgents } from '../state/agents'
import { useGroupLog } from '../state/groupLog'
import { useSession, rootsOfWid } from '../state/session'
import { getApiFor, openNamedPanel } from '../dock/registry'
import { folderName } from '../state/teamOps'
import { useT } from '../i18n'
import '../styles/team.css'
import { teamColor } from '../lib/teamColor'

// The team, above the composer of each of its panes: who else is on it, what
// each is doing right now, and the goal they share. A team is talked to through
// its lead's own chat, so this is where the rest of the team is visible while
// you do; a click goes to a teammate's pane, and @ addresses it from here.
export default function TeamBar({
  workspace,
  chatKey,
  onMention
}: {
  workspace: string
  chatKey: string
  onMention: (title: string) => void
}): JSX.Element | null {
  const t = useT()
  const team = useAgentGroups((s) => (s.byWorkspace[workspace] ?? []).find((g) => g.members.some((m) => m.chatKey === chatKey)))
  useRoster((s) => s.rev)
  useRoster((s) => s.live)
  useAgents((s) => s.version)
  const events = useGroupLog((s) => s.byWorkspace[workspace])
  const sessions = useSession((s) => s.sessions)
  if (!team) return null
  const roots = rootsOfWid(workspace, sessions)
  const multi = roots.length > 1
  const roster = rosterFor(workspace)
  const others = team.members.filter((m) => m.chatKey !== chatKey)
  const lead = team.members[0]
  const rows = others.map((m) => {
    const e = roster.find((r) => r.id === m.chatKey)
    const state = !e ? 'closed' : e.status === 'waiting' ? 'attention' : e.busy ? 'busy' : e.status === 'done' ? 'done' : 'idle'
    // What it is on: the task it took, else the last thing it was asked.
    const task = (team.tasks ?? []).find((x) => x.owner === m.chatKey && x.status === 'doing')
    const asked = [...(events ?? [])].reverse().find((x) => x.group === team.group && x.kind === 'ask' && x.to === m.chatKey)
    return { m, e, state, doing: task ? `#${task.id} ${task.text}` : (asked?.text ?? '') }
  })
  const openTasks = (team.tasks ?? []).filter((x) => x.status !== 'done').length
  const label = (s: string): string =>
    s === 'closed' ? t('team.closed') : s === 'attention' ? t('team.needsYou') : s === 'busy' ? t('team.busy') : s === 'done' ? t('team.answered') : t('team.idle')
  // One quiet line: the team, then a chip a teammate. It sits over the composer
  // of every member, so it has to cost one row and no box.
  return (
    <div className="team-bar">
      <button className="team-bar-team" title={t('team.openBoard')} onClick={() => openNamedPanel('agentgroup')}>
        <span className="team-dot" style={{ background: teamColor(team.color) }} aria-hidden />
        <span className="team-bar-name">{team.group}</span>
      </button>
      {team.goal?.trim() ? (
        <span className="team-bar-goal" title={team.goal}>
          {team.goal.trim()}
        </span>
      ) : (
        openTasks > 0 && <span className="team-bar-goal">{t('team.nTasks', { n: openTasks })}</span>
      )}
      <span className="team-bar-chips">
        {rows.map(({ m, state, doing }) => (
          <span className={`team-chip s-${state}`} key={m.chatKey}>
            <button
              className="team-chip-go"
              title={[m.chatKey === lead.chatKey ? t('team.lead') : '', label(state), doing].filter(Boolean).join(' · ')}
              onClick={() => getApiFor(workspace)?.getPanel(m.chatKey)?.api.setActive()}
            >
              <span className="team-chip-dot" aria-hidden />
              <span className="team-chip-name">{m.name}</span>
              {multi && <span className="team-chip-folder">{folderName(rootOfPane(m.chatKey) ?? roots[0])}</span>}
              {state !== 'idle' && <span className="team-chip-state">{label(state)}</span>}
            </button>
            <button
              className="team-chip-at"
              title={t('team.mention', { name: m.name })}
              onClick={() => onMention(roster.find((r) => r.id === m.chatKey)?.title ?? m.name)}
            >
              <AtSign size={10} />
            </button>
          </span>
        ))}
      </span>
    </div>
  )
}
