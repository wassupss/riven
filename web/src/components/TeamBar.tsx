import { useState } from 'react'
import { AtSign, ChevronDown, Folder, LayoutList } from 'lucide-react'
import { useAgentGroups } from '../state/agentGroups'
import { useRoster, rosterFor, rootOfPane } from '../state/roster'
import { useAgents } from '../state/agents'
import { useGroupLog } from '../state/groupLog'
import { useSession, rootsOfWid } from '../state/session'
import { getApiFor, openNamedPanel } from '../dock/registry'
import { folderName } from '../state/teamOps'
import { hueColor } from '../lib/avatar'
import { useT } from '../i18n'
import '../styles/team.css'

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
  const [open, setOpen] = useState(true)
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
  const working = rows.filter((r) => r.state === 'busy').length
  const needs = rows.filter((r) => r.state === 'attention').length
  const openTasks = (team.tasks ?? []).filter((x) => x.status !== 'done').length
  const label = (s: string): string =>
    s === 'closed' ? t('team.closed') : s === 'attention' ? t('team.needsYou') : s === 'busy' ? t('team.busy') : s === 'done' ? t('team.answered') : t('team.idle')
  return (
    <div className="team-bar">
      <div className="team-bar-head">
        <span className="team-dot" style={{ background: hueColor(team.color ?? 0) }} aria-hidden />
        <span className="team-bar-name">{team.group}</span>
        {lead.chatKey === chatKey && <span className="team-lead">{t('team.lead')}</span>}
        <span className="team-bar-sum">
          {team.goal?.trim()
            ? team.goal.trim()
            : [
                t('team.members', { n: team.members.length }),
                working ? t('team.nWorking', { n: working }) : '',
                needs ? t('team.nNeeds', { n: needs }) : '',
                openTasks ? t('team.nTasks', { n: openTasks }) : ''
              ]
                .filter(Boolean)
                .join(' · ')}
        </span>
        <button className="team-bar-btn" title={t('team.openBoard')} onClick={() => openNamedPanel('agentgroup')}>
          <LayoutList size={12} />
        </button>
        <button className="team-bar-btn" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <ChevronDown size={12} />
        </button>
      </div>
      {open &&
        rows.map(({ m, state, doing }) => (
          <div className={`team-bar-row s-${state}`} key={m.chatKey}>
            <button
              className="team-bar-go"
              title={doing || undefined}
              onClick={() => getApiFor(workspace)?.getPanel(m.chatKey)?.api.setActive()}
            >
              <span className="team-bar-who">{m.name}</span>
              {m.chatKey === lead.chatKey && <span className="team-lead">{t('team.lead')}</span>}
              {multi && (
                <span className="agp-tag">
                  <Folder size={9} /> {folderName(rootOfPane(m.chatKey) ?? roots[0])}
                </span>
              )}
              <span className="team-bar-doing">{doing}</span>
              <span className={`team-bar-state s-${state}`}>{label(state)}</span>
            </button>
            <button className="team-bar-btn" title={t('team.mention', { name: m.name })} onClick={() => onMention(roster.find((r) => r.id === m.chatKey)?.title ?? m.name)}>
              <AtSign size={11} />
            </button>
            {state === 'busy' && <span className="agp-row-run" aria-hidden />}
          </div>
        ))}
    </div>
  )
}
