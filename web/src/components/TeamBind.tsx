import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, Folder, Link2, Plus, TerminalSquare } from 'lucide-react'
import { useUI } from '../state/ui'
import { useSession, rootsOfWid } from '../state/session'
import { useAgentGroups } from '../state/agentGroups'
import { useRoster } from '../state/roster'
import { openAgentPanes, bindTeam, addToTeam, spawnInRoot, folderName, nextTeamColor, type OpenPane } from '../state/teamOps'
import { keymap } from '../keybindings/keys'
import { useT } from '../i18n'
import '../styles/agent-group.css'
import '../styles/team.css'
import { teamColor } from '../lib/teamColor'

// Tie open agent panes into a team. There is no form: a pane already has its
// CLI, its model and its folder, so the only things to say are which panes, what
// the team is called, and who leads. A folder nobody works in yet can be given a
// new agent from the same list.
export default function TeamBind(): JSX.Element | null {
  const t = useT()
  const bind = useUI((s) => s.teamBind)
  const close = (): void => useUI.getState().setTeamBind(null)
  useRoster((s) => s.rev)
  const sessions = useSession((s) => s.sessions)
  const groups = useAgentGroups((s) => (bind ? s.byWorkspace[bind.ws] : undefined))
  const [name, setName] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const [newRoots, setNewRoots] = useState<string[]>([])
  const [lead, setLead] = useState<string | null>(null)
  const nameRef = useRef<HTMLInputElement>(null)

  const ws = bind?.ws ?? ''
  const roots = ws ? rootsOfWid(ws, sessions) : []
  const multi = roots.length > 1
  const panes = useMemo<OpenPane[]>(
    () => (ws ? openAgentPanes(ws).filter((p) => !p.team) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ws, groups, bind]
  )
  // Folders of the workspace nobody works in yet: an agent can be started there.
  const emptyRoots = multi && ws ? roots.filter((r) => !openAgentPanes(ws).some((p) => p.folder === r)) : []

  useEffect(() => {
    keymap.setModalOpen(!!bind)
    if (bind) {
      const first = bind.lead && panes.some((p) => p.id === bind.lead) ? [bind.lead] : []
      setPicked(first)
      setLead(first[0] ?? null)
      setNewRoots([])
      setName('')
      setTimeout(() => nameRef.current?.focus(), 20)
    }
    return () => keymap.setModalOpen(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bind])

  if (!bind) return null
  const adding = !!bind.group
  const count = picked.length + newRoots.length
  const enough = adding ? count >= 1 : count >= 2
  const color = teamColor(adding ? groups?.find((g) => g.group === bind.group)?.color : nextTeamColor(groups ?? []))

  const toggle = (id: string): void => {
    const next = picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]
    setPicked(next)
    // The lead is always one of the picked; the first picked leads until told otherwise.
    setLead((l) => (l && next.includes(l) ? l : (next[0] ?? null)))
  }
  const go = (): void => {
    if (!enough) return
    const chosen = panes.filter((p) => picked.includes(p.id))
    const all = [...chosen, ...newRoots.map((r) => spawnInRoot(ws, r))]
    if (adding) addToTeam(ws, bind.group!, all)
    else bindTeam(ws, name || t('team.nameDefault'), all, lead ?? all[0].id)
    close()
  }

  return createPortal(
    <div className="qp-backdrop" onClick={close}>
      <div
        className="qp-dialog team-bind"
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') close()
          else if (e.key === 'Enter' && !e.nativeEvent.isComposing) go()
        }}
      >
        <div className="team-bind-head">
          <span className="team-dot" style={{ background: color }} aria-hidden />
          {adding ? (
            <span className="team-bind-title">{t('team.addTo', { group: bind.group! })}</span>
          ) : (
            <input
              ref={nameRef}
              className="team-bind-name"
              value={name}
              placeholder={t('team.namePlaceholder')}
              onChange={(e) => setName(e.target.value)}
            />
          )}
        </div>
        <div className="qp-list team-bind-list">
          {panes.length === 0 && emptyRoots.length === 0 && <div className="qp-empty">{t('team.noneToAdopt')}</div>}
          {panes.map((p) => {
            const on = picked.includes(p.id)
            return (
              <div className={`agp-pick${on ? ' on' : ''}`} key={p.id}>
                <button className="agp-pick-main" onClick={() => toggle(p.id)} aria-pressed={on}>
                  <span className="agp-pick-check" aria-hidden>
                    {on && <Check size={11} />}
                  </span>
                  <span className="agp-pick-title">{p.title}</span>
                  <span className="agp-pick-meta">
                    {multi && (
                      <span className="agp-tag" title={p.folder}>
                        <Folder size={9} /> {folderName(p.folder)}
                      </span>
                    )}
                    <span className="agp-tag">
                      {p.terminal && <TerminalSquare size={9} />} {p.cli}
                    </span>
                  </span>
                </button>
                {on && !adding && (
                  <button
                    className={`agp-pick-lead${lead === p.id ? ' on' : ''}`}
                    onClick={() => setLead(p.id)}
                    title={t('team.makeLead')}
                  >
                    {t('team.lead')}
                  </button>
                )}
              </div>
            )
          })}
          {emptyRoots.map((r) => {
            const on = newRoots.includes(r)
            return (
              <div className={`agp-pick${on ? ' on' : ''}`} key={r}>
                <button
                  className="agp-pick-main"
                  onClick={() => setNewRoots((c) => (c.includes(r) ? c.filter((x) => x !== r) : [...c, r]))}
                  aria-pressed={on}
                  title={r}
                >
                  <span className="agp-pick-check" aria-hidden>
                    {on ? <Check size={11} /> : <Plus size={10} className="team-plus" />}
                  </span>
                  <span className="agp-pick-title dim">{t('team.spawnIn', { folder: folderName(r) })}</span>
                </button>
              </div>
            )
          })}
        </div>
        <div className="team-bind-foot">
          <span>{enough ? t('team.bindKeeps', { n: count }) : t(adding ? 'team.addNeed' : 'team.bindNeed')}</span>
          <button className="team-bind-go" disabled={!enough} onClick={go}>
            <Link2 size={13} /> {t(adding ? 'team.adoptGo' : 'team.bindDo')}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
