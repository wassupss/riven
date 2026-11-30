import { useEffect, useState } from 'react'
import type { DockviewPanelApi } from 'dockview-core'
import {
  TerminalSquare,
  Bot,
  FileCode,
  Globe,
  StickyNote,
  Server,
  Database,
  Search,
  GitBranch,
  Users,
  Sparkles,
  type LucideIcon
} from 'lucide-react'
import { pickInLauncher, pickAgentInLauncher, pickCliInLauncher, type NamedPanel } from '../registry'
import { pathOf, rootsOfWid, useSession } from '../../state/session'
import { lastTwo } from '../../lib/rootLabel'
import { useT } from '../../i18n'
import '../../styles/launcher.css'

// The empty "what do you want here?" panel shown as a new workspace's first pane
// and for ⌘D / ⌘⇧D splits. Picking a tile replaces this launcher with that panel.
export default function LauncherPanel({
  workspace,
  api,
  params
}: {
  workspace: string
  api: DockviewPanelApi
  /** A root the launcher was opened for: its panels go there, and the question is skipped. */
  params?: { root?: string }
}): JSX.Element {
  const t = useT()
  // A workspace with several root folders asks which one the panel is for. Until it
  // is answered, the picks below stay off, so nothing opens in a folder by accident.
  const sessions = useSession((s) => s.sessions)
  const roots = rootsOfWid(workspace, sessions)
  const [picked, setPicked] = useState<string | null>(params?.root ?? null)
  const askRoot = roots.length > 1 && !params?.root
  const root = askRoot ? picked : (params?.root ?? roots[0])
  const [clis, setClis] = useState<Array<{ name: string; cmd: string }>>([])
  const [agents, setAgents] = useState<Array<{ name: string; description: string }>>([])
  useEffect(() => {
    let live = true
    window.api.chat
      .detectClis()
      .then((r) => live && setClis(r.map((c) => ({ name: c.name, cmd: c.cmd }))))
      .catch(() => {})
    const af = window.api.chat.agents
    if (typeof af === 'function')
      af(pathOf(workspace))
        .then((a) => live && setAgents(a))
        .catch(() => live && setAgents([]))
    return () => {
      live = false
    }
  }, [workspace])

  // Panels (not agents): terminal + the singleton tools.
  const panels: Array<{ kind: NamedPanel; label: string; Icon: LucideIcon }> = [
    { kind: 'terminal', label: t('title.terminal'), Icon: TerminalSquare },
    { kind: 'editor', label: t('title.editor'), Icon: FileCode },
    { kind: 'preview', label: t('title.preview'), Icon: Globe },
    { kind: 'agentgroup', label: t('title.agentgroup'), Icon: Users },
    { kind: 'notes', label: t('title.notes'), Icon: StickyNote },
    { kind: 'api', label: t('title.api'), Icon: Server },
    { kind: 'db', label: t('title.db'), Icon: Database },
    { kind: 'search', label: t('title.search'), Icon: Search },
    { kind: 'git', label: t('title.git'), Icon: GitBranch }
  ]

  return (
    <div className="launcher">
      <div className="launcher-inner">
        <div className="launcher-head">
          <div className="launcher-title">{t('launcher.title')}</div>
        </div>

        {askRoot && (
          <>
            <div className="launcher-sub">{t('launcher.rootAsk')}</div>
            <div className="launcher-panels">
              {roots.map((r) => (
                <button
                  key={r}
                  title={r}
                  className={`launcher-panel${picked === r ? ' on' : ''}`}
                  onClick={() => setPicked(r)}
                >
                  <span>{lastTwo(r)}</span>
                </button>
              ))}
            </div>
          </>
        )}

        {/* Detected AI agents (Claude Code, Codex, …) — the mapped CLIs. */}
        <div className="launcher-sub">{t('qp.section.agent')}</div>
        <div className="launcher-cards">
          {clis.map((c) => (
            <button
              key={c.cmd}
              className="launcher-card"
              disabled={!root}
              onClick={() => pickCliInLauncher(api.id, c.cmd, root ?? undefined)}
            >
              <span className="launcher-card-icon">
                <Bot size={16} />
              </span>
              <span className="launcher-card-body">
                <span className="launcher-card-name">{c.name}</span>
                <span className="launcher-card-desc">{t('launcher.newChat')}</span>
              </span>
            </button>
          ))}
        </div>

        {/* Custom agents defined in .claude/agents. */}
        {agents.length > 0 && (
          <>
            <div className="launcher-sub">{t('launcher.agents')}</div>
            <div className="launcher-agents">
              {agents.map((a) => (
                <button
                  key={a.name}
                  className="launcher-agent"
                  title={a.description}
                  disabled={!root}
                  onClick={() => pickAgentInLauncher(api.id, a.name, root ?? undefined)}
                >
                  <Sparkles size={14} />
                  <span>{a.name}</span>
                </button>
              ))}
            </div>
          </>
        )}

        {/* Panels: secondary to the agents above, so they sit as quiet chips. */}
        <div className="launcher-sub">{t('qp.section.panel')}</div>
        <div className="launcher-panels">
          {panels.map(({ kind, label, Icon }) => (
            <button
              key={kind}
              className="launcher-panel"
              disabled={!root}
              onClick={() => pickInLauncher(api.id, kind, root ?? undefined)}
            >
              <Icon size={14} />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
