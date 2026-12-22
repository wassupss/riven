import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { IDockviewPanelHeaderProps } from 'dockview-react'
import { confirmPaneClose, confirmPanesClose, setChatTitle, setTabColor, widForApi, openNamedPanel } from './registry'
import { useAgentGroups } from '../state/agentGroups'
import { useUI } from '../state/ui'
import { leaveTeam } from '../state/teamOps'
import { focusPane } from '../keybindings/focus'
import { useAgents, getAgentStatus } from '../state/agents'
import { cliLive } from '../state/cliChats'
import { useRoster } from '../state/roster'
import { activityOf } from '../state/rosterActivity'
import { loadPaneState, pathOf, rootsOfWid, useSession } from '../state/session'
import { lastTwo } from '../lib/rootLabel'
import { tintStyle, hueColor, encodeAvatar, AVATAR_COLOR_COUNT, AVATAR_NONE } from '../lib/avatar'
import { useT } from '../i18n'
import { Check, Smartphone, X } from 'lucide-react'
import { setTermShared } from '../state/remoteTerms'
import '../styles/remote-terms.css'
import { hostFor, type Host } from '../lib/hostWindow'
import { isBgKind } from '../state/panelBackground'
import { StatusIcon, type StatusKind } from '../components/ui/status-icon'
import PanelBgDialog from './PanelBgDialog'
import '../styles/team.css'
import { teamColor } from '../lib/teamColor'

// Custom dockview tab: double-click the title to rename the panel. The name is
// persisted with the layout (dockview serializes the title). Chat panes also show
// a deterministic agent avatar (same face as the org chart / native dock tabs).
export default function RivenTab(props: IDockviewPanelHeaderProps): JSX.Element {
  const { api, containerApi } = props
  const t = useT()
  const activeWorkspace = useSession((s) => s.activeWorkspace)
  // The workspace this tab belongs to (its dockview), so colours are stored/read
  // under the right workspace even for singleton ids ('git') that repeat per ws.
  const workspace = widForApi(containerApi) ?? activeWorkspace ?? ''
  const [title, setTitle] = useState(api.title ?? '')
  const [editing, setEditing] = useState(false)
  const [avatarRev, setAvatarRev] = useState(0) // bump to re-read the override
  const [menu, setMenu] = useState<{ x: number; y: number; host: Host } | null>(null)
  // The panel background dialog, opened from the menu in the tab's own window.
  const [bgHost, setBgHost] = useState<Host | null>(null)
  // The panel's kind (Workbench's component name); the launcher has no background.
  const kind = containerApi.getPanel(api.id)?.view.contentComponent
  const isChat = api.id.startsWith('chat-')
  const isTerm = api.id.startsWith('term-')
  // The team this pane is on: its colour runs along the top of the tab, so the
  // panes of one team can be told at a glance.
  const team = useAgentGroups((s) =>
    workspace ? (s.byWorkspace[workspace] ?? []).find((g) => g.members.some((m) => m.chatKey === api.id)) : undefined
  )
  // A terminal the user chose to show on paired phones (state/remoteTerms).
  const shared = useSession((s) => isTerm && s.sessions[workspace]?.panes?.[api.id]?.remoteShare === true)
  // Re-read the pane's agent status on every roster change so the tab title can
  // shimmer while it's running (native dock-tab parity).
  useAgents((s) => s.version)
  // A TERMINAL's activity doesn't live in the agent registry — that only knows
  // native chat panes. It comes from main (pty:status / pty:agent) via the
  // roster, which is also why it survives the pane being unmounted. Reading only
  // the registry, as this did, pinned every terminal tab to 'idle': a CLI
  // running in a terminal never shimmered and never showed its done ring.
  const live = useRoster((s) => s.live[api.id])
  const status = activityOf(live ?? {}, isChat ? getAgentStatus(api.id) : null).status
  // One status for every agent pane, terminal CLI or native chat, drawn with the
  // same StatusIcon the sidebar uses: working, needs you, finished, or nothing.
  const dot: StatusKind =
    status === 'busy' ? 'busy' : status === 'waiting' ? 'attn' : status === 'done' ? 'done' : 'idle'

  useEffect(() => {
    // The workspace rail names panes too; tell it whenever this tab is retitled
    // (a CLI's conversation title, a rename) so the two never disagree.
    const publish = (): void => {
      const next = api.title ?? ''
      setTitle(next)
      if (useRoster.getState().live[api.id]?.tabTitle !== next) useRoster.getState().patch(api.id, { tabTitle: next })
    }
    publish()
    const d = api.onDidTitleChange(publish)
    return () => d.dispose()
  }, [api])

  // Re-read the colour override when it changes for this pane (any panel kind).
  useEffect(() => {
    const onAvatar = (e: Event): void => {
      if ((e as CustomEvent).detail === api.id) setAvatarRev((n) => n + 1)
    }
    window.addEventListener('riven:chatavatar', onAvatar)
    return () => window.removeEventListener('riven:chatavatar', onAvatar)
  }, [api])

  const commit = (v: string): void => {
    const tv = v.trim()
    // Go through setChatTitle rather than api.setTitle: a bare setTitle only
    // repaints this tab, leaving the persisted pane state and — for a chat pane
    // — the agent's own title behind, so the rail roster and `riven_ask_agent`
    // kept using the auto-generated name the user had just renamed away.
    if (tv) setChatTitle(api.id, tv)
    setEditing(false)
  }

  // Close every tab in this tab's group.
  const closeGroup = (): void => {
    const panels = api.group?.panels ? [...api.group.panels] : []
    // One question for the whole group, not one per pane.
    if (!confirmPanesClose(panels.map((p) => p.id))) return
    for (const p of panels) p.api.close()
  }

  // Whole-tab tint (avatarRev re-reads after an edit). Any panel can be coloured
  // via the right-click menu; chat panes also get a deterministic default tint.
  void avatarRev
  const override = loadPaneState(workspace, api.id).avatar ?? null
  const nameKey = title.split(' · ')[0] || title
  // Tint only when a colour was explicitly chosen (tintStyle returns null for no
  // override / "none"). No auto colour on new chats.
  const tint = tintStyle(nameKey, override)
  // A terminal's stored title opens with a prompt mark ("❯ 터미널"): the mark is how
  // the rail tells a generic title from a named one, and it is not shown.
  const shown = title.replace(/^❯\s*/, '')
  // In a workspace of several roots, a pane that runs somewhere says where: its
  // root's name as a badge beside the title.
  const runs = isTerm || isChat || api.id.startsWith('clichat-')
  const roots = useSession((s) => (runs && workspace ? rootsOfWid(workspace, s.sessions).join('\n') : ''))
  const rootList = roots ? roots.split('\n') : []
  const paneRoot =
    rootList.length > 1
      ? ((containerApi.getPanel(api.id)?.params as { root?: string } | undefined)?.root ?? pathOf(workspace))
      : null
  const baseOf = (p: string): string => p.replace(/\/+$/, '').split('/').pop() || p
  // Two roots of one name (a repo and its worktree) are told apart by their parent.
  const rootName = paneRoot
    ? rootList.some((r) => r !== paneRoot && baseOf(r) === baseOf(paneRoot))
      ? lastTwo(paneRoot)
      : baseOf(paneRoot)
    : null

  return (
    <div
      className={`riven-tab${status === 'done' ? ' done' : ''}${tint ? ' tinted' : ''}`}
      style={tint ? { background: tint.background, color: tint.color } : undefined}
      onClick={(e) => {
        if (editing || e.detail > 1) return
        requestAnimationFrame(() => {
          if (api.isActive) focusPane(api.id)
        })
      }}
      onDoubleClick={() => setEditing(true)}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
        setMenu({ x: e.clientX, y: e.clientY, host: hostFor(e.currentTarget) }) // a popped-out tab's own window
      }}
      title="더블클릭하여 이름 변경"
    >
      {editing ? (
        <input
          className="riven-tab-input"
          autoFocus
          defaultValue={shown}
          onClick={(e) => e.stopPropagation()}
          onBlur={(e) => commit(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit(e.currentTarget.value)
            else if (e.key === 'Escape') setEditing(false)
          }}
        />
      ) : (
        <span className="riven-tab-title">
          {/* One row, one gap: the team's dot, the status, the name, where it runs. */}
          {team && (
            <span
              className="riven-tab-team"
              style={{ background: teamColor(team.color) }}
              title={`${team.group}${team.members[0]?.chatKey === api.id ? ` · ${t('team.lead')}` : ''}`}
            />
          )}
          <StatusIcon kind={dot} size={12} />
          {shared && (
            <span className="riven-tab-remote" title={t('remoteTerm.sharedTip')}>
              <Smartphone size={10} />
            </span>
          )}
          <span className={`riven-tab-label${status === 'busy' ? ' shimmer' : ''}`}>{shown}</span>
          {rootName && (
            <span className="riven-tab-root" title={paneRoot ?? undefined}>
              {rootName}
            </span>
          )}
        </span>
      )}
      <span
        className="riven-tab-close"
        title="닫기"
        onClick={(e) => {
          e.stopPropagation()
          if (confirmPaneClose(api.id)) api.close()
        }}
      >
        <X size={11} />
      </span>
      {menu &&
        createPortal(
          <div
            className="ctx-backdrop"
            onClick={() => setMenu(null)}
            onContextMenu={(e) => {
              e.preventDefault()
              e.stopPropagation()
              setMenu(null)
            }}
          >
            <div
              className="context-menu"
              style={{ left: Math.min(menu.x, menu.host.win.innerWidth - 200), top: Math.min(menu.y, menu.host.win.innerHeight - 300) }}
              onClick={(e) => e.stopPropagation()}
            >
              {cliLive(api.id)?.terminal && (
                <>
                  <div
                    className="context-item"
                    onClick={() => {
                      setMenu(null)
                      api.setActive()
                      window.api.cliChat.terminal(api.id, false)
                    }}
                  >
                    {t('clichat.showChat')}
                  </div>
                  <div className="context-sep" />
                </>
              )}
              <div
                className="context-item"
                onClick={() => {
                  setMenu(null)
                  if (confirmPaneClose(api.id)) api.close()
                }}
              >
                {t('tab.closePanel')}
              </div>
              <div
                className="context-item"
                onClick={() => {
                  setMenu(null)
                  closeGroup()
                }}
              >
                {t('tab.closeAllTabs')}
              </div>
              {workspace && (isChat || api.id.startsWith('clichat-') || (isTerm && live?.agent)) && (
                <>
                  <div className="context-sep" />
                  {team ? (
                    <>
                      <div
                        className="context-item"
                        onClick={() => {
                          setMenu(null)
                          useUI.getState().setTeamBind({ ws: workspace, group: team.group })
                        }}
                      >
                        {t('team.addMenu')}
                      </div>
                      {team.members[0]?.chatKey !== api.id && (
                        <div
                          className="context-item"
                          onClick={() => {
                            setMenu(null)
                            useAgentGroups.getState().setLead(workspace, team.group, api.id)
                          }}
                        >
                          {t('team.leadMenu')}
                        </div>
                      )}
                      <div
                        className="context-item"
                        onClick={() => {
                          setMenu(null)
                          openNamedPanel('agentgroup')
                        }}
                      >
                        {t('team.openBoard')}
                      </div>
                      <div
                        className="context-item"
                        onClick={() => {
                          setMenu(null)
                          leaveTeam(workspace, api.id)
                        }}
                      >
                        {t('team.leaveMenu')}
                      </div>
                    </>
                  ) : (
                    <div
                      className="context-item"
                      onClick={() => {
                        setMenu(null)
                        useUI.getState().setTeamBind({ ws: workspace, lead: api.id })
                      }}
                    >
                      {t('team.bindMenu')}
                    </div>
                  )}
                </>
              )}
              {isTerm && (
                <>
                  <div className="context-sep" />
                  {/* Off unless the user turns it on here; a phone cannot. */}
                  <div
                    className="context-item remote-share-item"
                    role="menuitemcheckbox"
                    aria-checked={shared}
                    onClick={() => {
                      setMenu(null)
                      setTermShared(workspace, api.id, !shared)
                    }}
                  >
                    <span className="remote-share-check">{shared ? <Check size={12} /> : null}</span>
                    {t('remoteTerm.share')}
                  </div>
                </>
              )}
              <div className="context-sep" />
              <div className="context-label">{t('tab.color')}</div>
              <div className="tab-swatches">
                {Array.from({ length: AVATAR_COLOR_COUNT }, (_, c) => (
                  <button
                    key={c}
                    className="tab-swatch"
                    style={{ background: hueColor(c) }}
                    aria-label={`color ${c}`}
                    onClick={() => {
                      setTabColor(workspace, api.id, encodeAvatar(0, c))
                      setMenu(null)
                    }}
                  />
                ))}
              </div>
              <div
                className="context-item"
                onClick={() => {
                  setTabColor(workspace, api.id, AVATAR_NONE)
                  setMenu(null)
                }}
              >
                {t('tab.colorNone')}
              </div>
              {isBgKind(kind) && (
                <>
                  <div className="context-sep" />
                  <div
                    className="context-item"
                    onClick={() => {
                      setBgHost(menu.host)
                      setMenu(null)
                    }}
                  >
                    {t('tab.background')}
                  </div>
                </>
              )}
            </div>
          </div>,
          menu.host.doc.body
        )}
      {bgHost && isBgKind(kind) && (
        <PanelBgDialog
          workspace={workspace}
          panelId={api.id}
          kind={kind}
          title={title}
          host={bgHost}
          onClose={() => setBgHost(null)}
        />
      )}
    </div>
  )
}
