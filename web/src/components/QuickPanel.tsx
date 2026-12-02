import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  TerminalSquare,
  Bot,
  Sparkles,
  FileCode,
  GitBranch,
  Search,
  Globe,
  PanelLeft,
  ExternalLink,
  StickyNote,
  Send,
  Database,
  Columns3,
  Egg,
  Folder,
  Link2
} from 'lucide-react'
import { useUI } from '../state/ui'
import { useSettings } from '../state/settings'
import { useSession, pathOf, rootsOfWid } from '../state/session'
import { lastTwo } from '../lib/rootLabel'
import {
  addTerminal,
  addRootPanel,
  launchAgentInRoot,
  openAgentChatInRoot,
  togglePanel,
  popoutActive,
  launchAgent,
  openAgentChat,
  openNamedPanel,
  tidyLayout,
  type NamedPanel
} from '../dock/registry'
import { keymap } from '../keybindings/keys'
import { useT } from '../i18n'

interface Item {
  id: string
  label: string
  hint?: string
  section: string
  icon: JSX.Element
  run: () => void
  // Panel kind this item opens — set for anything that can be placed in a split.
  panelId?: NamedPanel
  // Opens this item in one root folder of the workspace. Set for the items that have one.
  runIn?: (root: string, wid: string) => void
}

// Keyboard-driven quick actions dialog (new terminal / chat / agent / panels /
// view). Type to filter, ↑/↓ to move, Enter to run, Esc to close.
export default function QuickPanel(): JSX.Element | null {
  const t = useT()
  const open = useUI((s) => s.quickPanel)
  const splitDir = useUI((s) => s.quickSplitDir)
  const setOpen = useUI((s) => s.setQuickPanel)
  const toggleSidebar = useUI((s) => s.toggleSidebar)
  const profiles = useSettings((s) => s.settings.terminalProfiles)
  const petShow = useSettings((s) => s.settings.petShow)
  const [clis, setClis] = useState<Array<{ name: string; cmd: string }>>([])
  const [agents, setAgents] = useState<Array<{ name: string; description: string }>>([])
  const [idx, setIdx] = useState(0)
  const [query, setQuery] = useState('')
  // A workspace with several root folders asks, first, which one a new panel is for.
  const wid = useSession((s) => s.activeWorkspace)
  const sessions = useSession((s) => s.sessions)
  const roots = wid ? rootsOfWid(wid, sessions) : []
  const askRoot = roots.length > 1
  const [rootPick, setRootPick] = useState<string | null>(null)
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([])
  const inputRef = useRef<HTMLInputElement>(null)

  const all = useMemo<Item[]>(() => {
    const sPanel = t('qp.section.panel')
    const sAgent = t('qp.section.agent')
    const sView = t('qp.section.view')
    const arr: Item[] = [
      {
        id: 'new-terminal',
        label: t('toolbar.newTerminal'),
        hint: '⌘T',
        section: sPanel,
        icon: <TerminalSquare size={15} />,
        panelId: 'terminal',
        run: () => addTerminal(),
        runIn: (r, w) => addRootPanel('terminal', r, w)
      },
      {
        id: 'editor',
        label: t('toolbar.panel.editor'),
        section: sPanel,
        icon: <FileCode size={15} />,
        panelId: 'editor',
        run: () => togglePanel('editor')
      },
      {
        id: 'preview',
        label: t('qp.browser'),
        hint: '⌘⇧V',
        section: sPanel,
        icon: <Globe size={15} />,
        panelId: 'preview',
        run: () => togglePanel('preview')
      },
      {
        id: 'search',
        label: t('toolbar.panel.search'),
        hint: '⌘⇧F',
        section: sPanel,
        icon: <Search size={15} />,
        panelId: 'search',
        run: () => togglePanel('search'),
        runIn: (r, w) => addRootPanel('search', r, w)
      },
      {
        id: 'git',
        label: 'Git',
        hint: '⌘⇧G',
        section: sPanel,
        icon: <GitBranch size={15} />,
        panelId: 'git',
        run: () => togglePanel('git'),
        runIn: (r, w) => addRootPanel('git', r, w)
      },
      {
        id: 'notes',
        label: t('title.notes'),
        section: sPanel,
        icon: <StickyNote size={15} />,
        panelId: 'notes',
        run: () => togglePanel('notes')
      },
      {
        id: 'api',
        label: t('title.api'),
        section: sPanel,
        icon: <Send size={15} />,
        panelId: 'api',
        run: () => togglePanel('api')
      },
      {
        id: 'db',
        label: t('title.db'),
        section: sPanel,
        icon: <Database size={15} />,
        panelId: 'db',
        run: () => togglePanel('db')
      }
    ]
    arr.push({
      id: 'tidy',
      label: t('qp.tidyLayout'),
      section: sPanel,
      icon: <Columns3 size={15} />,
      run: () => {
        tidyLayout()
      }
    })
    // Agent group panel: compose/manage a team of agents inside a dockable panel.
    arr.push({
      id: 'agentgroup',
      label: t('title.agentgroup'),
      section: sAgent,
      icon: <Bot size={15} />,
      panelId: 'agentgroup',
      run: () => togglePanel('agentgroup')
    })
    // Tie open agent panes into a team (no panel of its own: a dialog).
    arr.push({
      id: 'teambind',
      label: t('team.bindMenu'),
      section: sAgent,
      icon: <Link2 size={15} />,
      run: () => {
        const ws = useSession.getState().activeWorkspace
        if (ws) setTimeout(() => useUI.getState().setTeamBind({ ws }), 0)
      }
    })
    // Agents: the AI CLIs actually installed on this machine, each opening its own
    // panel (native chat for Claude, a terminal running the CLI otherwise). Custom
    // terminal profiles that just relaunch a detected CLI are skipped so the same
    // agent doesn't appear twice (e.g. "Claude Code" + a "claude" profile).
    const cliCmds = new Set(clis.map((c) => c.cmd))
    for (const c of clis) {
      arr.push({
        id: `agent:${c.cmd}`,
        label: c.name,
        section: sAgent,
        icon: <Bot size={15} />,
        run: () => launchAgent(c.cmd),
        runIn: (r, w) => launchAgentInRoot(c.cmd, r, w)
      })
    }
    for (const p of profiles) {
      const base = p.command.trim().split(/\s+/)[0]
      if (cliCmds.has(base)) continue // already listed as a detected CLI
      arr.push({
        id: `profile:${p.name}`,
        label: p.name,
        section: sAgent,
        icon: <TerminalSquare size={15} />,
        run: () => launchAgent(p.command),
        runIn: (r, w) => launchAgentInRoot(p.command, r, w)
      })
    }
    // Custom agents defined in .claude/agents/*.md (project + ~) — each opens a new
    // native chat pane running `claude --agent <name>`, like Claude Code's agents.
    for (const a of agents) {
      arr.push({
        id: `customagent:${a.name}`,
        label: a.name,
        hint: a.description || undefined,
        section: sAgent,
        icon: <Sparkles size={15} />,
        run: () => openAgentChat(a.name),
        runIn: (r, w) => openAgentChatInRoot(a.name, r, w)
      })
    }
    arr.push(
      {
        id: 'sidebar',
        label: t('toolbar.toggleSidebar'),
        hint: '⌘B',
        section: sView,
        icon: <PanelLeft size={15} />,
        run: () => toggleSidebar()
      },
      {
        id: 'explorer',
        label: t('toolbar.toggleExplorer'),
        hint: '⌘⇧B',
        section: sView,
        icon: <PanelLeft size={15} />,
        run: () => togglePanel('explorer'),
        runIn: (r, w) => addRootPanel('explorer', r, w)
      },
      {
        id: 'pet',
        // The pet floats over the workbench rather than living in a tab, so this
        // is how you get it back after hiding it.
        label: petShow ? t('pet.hideCmd') : t('pet.show'),
        section: sView,
        icon: <Egg size={15} />,
        run: () => useSettings.getState().set({ petShow: !petShow })
      },
      {
        id: 'popout',
        label: t('toolbar.popout'),
        // ⌘⇧O — matches the `panel.popout` binding. It read ⌘⇧P, which is the
        // command palette, so following the hint opened the palette and the
        // pop-out looked like it had been removed.
        hint: '⌘⇧O',
        section: sView,
        icon: <ExternalLink size={15} />,
        run: () => popoutActive()
      }
    )
    return arr
  }, [profiles, clis, agents, t, toggleSidebar, petShow])

  const items = useMemo(() => {
    let base = all
    if (askRoot && rootPick == null) {
      // The root step: each root is an item; picking one moves on to the panels.
      base = roots.map<Item>((r) => ({
        id: `root:${r}`,
        label: lastTwo(r),
        section: t('launcher.rootAsk'),
        icon: <Folder size={15} />,
        run: () => setRootPick(r)
      }))
    }
    // In split mode only panels can be placed beside the active one.
    if (splitDir && !(askRoot && rootPick == null)) base = base.filter((it) => it.panelId)
    const q = query.trim().toLowerCase()
    return q ? base.filter((it) => it.label.toLowerCase().includes(q)) : base
  }, [all, query, splitDir, askRoot, rootPick, roots, t])

  useEffect(() => {
    keymap.setModalOpen(open)
    if (open) {
      setIdx(0)
      setQuery('')
      setRootPick(null)
      // Refresh the installed-CLI list each time the picker opens.
      window.api.chat.detectClis().then((r) => setClis(r.map((c) => ({ name: c.name, cmd: c.cmd }))))
      // And this workspace's custom agents (.claude/agents). Guard the method in
      // case the preload is stale (dev reload before a full app restart).
      const ws = useSession.getState().activeWorkspace
      if (ws && typeof window.api.chat.agents === 'function')
        window.api.chat.agents(pathOf(ws)).then(setAgents).catch(() => setAgents([]))
      setTimeout(() => inputRef.current?.focus(), 20)
    }
    return () => keymap.setModalOpen(false)
  }, [open])

  useEffect(() => setIdx(0), [query, rootPick])

  // Custom agents are per folder: once a root is picked, list that root's.
  useEffect(() => {
    if (!open || !rootPick || typeof window.api.chat.agents !== 'function') return
    let live = true
    window.api.chat
      .agents(rootPick)
      .then((a) => live && setAgents(a))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [open, rootPick])

  const run = (i: number): void => {
    const it = items[i]
    if (!it) return
    // The root step keeps the dialog open: the panels come next.
    if (askRoot && rootPick == null) return it.run()
    setOpen(false)
    if (askRoot && rootPick && it.runIn && wid) return it.runIn(rootPick, wid)
    // In split mode, place the chosen panel beside the active one.
    if (splitDir && it.panelId) openNamedPanel(it.panelId, splitDir)
    else it.run()
  }

  useEffect(() => {
    if (open) itemRefs.current[idx]?.scrollIntoView({ block: 'nearest' })
  }, [idx, open])

  if (!open) return null

  // Render grouped by section while keeping a flat index for keyboard nav.
  let flat = -1
  const sections: string[] = []
  for (const it of items) if (!sections.includes(it.section)) sections.push(it.section)

  return createPortal(
    <div className="qp-backdrop" onClick={() => setOpen(false)}>
      <div className="qp-dialog" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <input
          ref={inputRef}
          className="qp-input"
          value={query}
          placeholder={
            splitDir
              ? t(splitDir === 'right' ? 'qp.splitRightPick' : 'qp.splitDownPick')
              : t('qp.placeholder')
          }
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setIdx((i) => (i + 1) % Math.max(1, items.length))
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setIdx((i) => (i - 1 + items.length) % Math.max(1, items.length))
            } else if (e.key === 'Enter') {
              e.preventDefault()
              run(idx)
            } else if (e.key === 'Escape') {
              e.preventDefault()
              setOpen(false)
            }
          }}
        />
        {askRoot && rootPick && (
          <button className="qp-root" onClick={() => setRootPick(null)} title={rootPick}>
            {lastTwo(rootPick)} · {t('qp.changeRoot')}
          </button>
        )}
        <div className="qp-list">
          {items.length === 0 && <div className="qp-empty">{t('common.noResults')}</div>}
          {sections.map((sec) => (
            <div key={sec} className="qp-group">
              <div className="qp-group-label">{sec}</div>
              {items
                .filter((it) => it.section === sec)
                .map((it) => {
                  flat++
                  const i = flat
                  return (
                    <button
                      key={it.id}
                      ref={(el) => (itemRefs.current[i] = el)}
                      className={`qp-item${i === idx ? ' active' : ''}`}
                      onMouseMove={() => setIdx(i)}
                      onClick={() => run(i)}
                      title={it.hint && it.hint.length > 24 ? it.hint : undefined}
                    >
                      <span className="qp-icon">{it.icon}</span>
                      <span className="qp-label">{it.label}</span>
                      {it.hint && <span className="qp-hint">{it.hint}</span>}
                    </button>
                  )
                })}
            </div>
          ))}
        </div>
        <div className="qp-foot">↑↓ 이동 · ↵ 실행 · esc 닫기</div>
      </div>
    </div>,
    document.body
  )
}
