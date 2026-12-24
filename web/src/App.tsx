import { useEffect, useState } from 'react'
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels'
import Workbench from './dock/Workbench'
// Registers what a closed workspace takes with it (side-effect import).
import './state/workspaceCleanup'
import { isPageHidden } from './lib/windowVisibility'
import WorkspaceTabs from './components/WorkspaceTabs'
import { Folder, PanelLeft, Settings as SettingsIcon } from 'lucide-react'
import ImageLightbox from './components/ImageLightbox'
import PortsWidget from './components/PortsWidget'
import ScriptRunner from './components/ScriptRunner'
import PersonalAssistant from './components/PersonalAssistant'
import StatusBar from './components/StatusBar'
import ErrorBoundary from './components/ErrorBoundary'
import AgentWatch from './components/AgentWatch'
import SettingsModal from './components/SettingsModal'
import CliUpdatePrompt from './components/CliUpdatePrompt'
import Palette from './components/Palette'
import QuickPanel from './components/QuickPanel'
import AgentPicker from './components/AgentPicker'
import TeamBind from './components/TeamBind'
import AskUserModal from './components/AskUserModal'
import ConfirmDialog from './components/ConfirmDialog'
import RemotePairPrompt from './components/RemotePairPrompt'
import { useAskUser } from './state/askUser'
import { useUsage } from './state/usage'
import { initBrowserEvents } from './state/browser'
import { registerMcpToolHandler, __devDispatch } from './state/mcpTools'
import { startTrayFeed } from './state/trayFeed'
import { startRemote } from './state/remote'
import { startCliChats } from './state/cliChats'
import { startRoster, useRoster, rosterFor, markPaneSeen, busyWorkspaces } from './state/roster'
import { startTeamSync } from './state/teamSync'
import { useAgentGroups } from './state/agentGroups'
import { nextMounted } from './state/mountPolicy'
import { startJobRunner } from './state/jobRunner'
import { useUI } from './state/ui'
import {
  useSession,
  loadPersistedSessions,
  pathOf,
  widForPane,
  allPersistedPaneIds
} from './state/session'
import { loadEnv } from './state/env'
import { loadSettings, getSettings, useSettings } from './state/settings'
import { useAuth } from './state/auth'
import { applyTheme } from './state/themes'
import { applyEditorKeymap, loadEditorKeymap } from './state/editorKeymaps'
import { registerSnippets } from './editor/snippets'
import { injectImportedFonts } from './state/fonts'
import { collectBackgrounds } from './lib/panelBackground'
import UsagePinned from './components/UsagePinned'
import { keymap } from './keybindings/keys'
import { registerDefaultActions } from './keybindings/actions'
import { useUpdate } from './state/update'
import { closeInnerTab, initFocusTracking } from './keybindings/focus'
import {
  getActiveApi,
  getApiFor,
  confirmTerminalClose,
  widForApi,
  addTerminal,
  addChat,
  bumpPaneSeq
} from './dock/registry'
import { lspDebug } from './lsp/client'
import { useTabBadge } from './state/tabBadge'
import { useT } from './i18n'

export default function App(): JSX.Element {
  const t = useT()
  const ready = useSession((s) => s.ready)
  const openWorkspaces = useSession((s) => s.openWorkspaces)
  const activeWorkspace = useSession((s) => s.activeWorkspace)
  const wsNames = useSession((s) => s.names)
  const showSidebar = useUI((s) => s.showSidebar)
  const openSettings = useUI((s) => s.openSettings)
  const wsName = activeWorkspace
    ? wsNames[activeWorkspace] ?? pathOf(activeWorkspace).split('/').pop() ?? ''
    : ''
  const wsPath = activeWorkspace ? pathOf(activeWorkspace).replace(/^\/Users\/[^/]+/, '~') : ''

  // Mount a workspace's dockview only once it has been activated (i.e. visible),
  // then keep it mounted. Restoring a saved layout into a hidden (0×0) dockview
  // mangles it — panels drop / positions collapse — and that corrupted layout
  // then overwrites the good save. Lazy-mounting means every restore happens at a
  // real size. Already-open terminals still persist across switches.
  // Keep only the N most-recently-active workspaces mounted. Previously EVERY
  // visited workspace stayed mounted forever (hidden), so its panels — chats,
  // terminals, Monaco editors: all stayed live. With several heavy
  // workspaces this ballooned the renderer heap (measured 2.5GB) and thrashed the
  // GC, making the whole app lag on every action. An LRU bounds the live set.
  //
  // Unmounting is NOT free, though: the CLI child and the PTY survive in main,
  // but the panel's React state does not. A chat that was mid-turn came back
  // idle, with the streamed reply gone (the on-disk transcript only holds
  // COMPLETED turns) and any riven_ask_agent waiter never resolving. So a
  // workspace with a pane mid-turn is held mounted until it finishes — the
  // roster tracks busy per pane at app level, which stays truthful while the
  // workspace is unmounted. The held set drains by itself as turns end.
  const MAX_MOUNTED = 3
  const [activated, setActivated] = useState<string[]>([])
  useEffect(() => {
    if (!activeWorkspace) return
    setActivated((a) => nextMounted(a, activeWorkspace, openWorkspaces, busyWorkspaces(), MAX_MOUNTED))
  }, [activeWorkspace, openWorkspaces])

  // Always watch the active workspace (independent of whether the editor is open)
  // so agent edits are detected reliably.
  useEffect(() => {
    if (activeWorkspace) window.api.bridge.watchStart(pathOf(activeWorkspace))
  }, [activeWorkspace])

  const usagePinned = useSettings((s) => s.settings.usagePinned)

  useEffect(() => {
    registerDefaultActions()
    // Dev/e2e only: lets scripts/e2e-terminal-smoke.mjs drive the real UI over CDP.
    if (import.meta.env.DEV) {
      ;(window as unknown as { __riven?: unknown }).__riven = {
        addTerminal,
        addChat,
        lspDebug,
        tabBadge: useTabBadge,
        mcpDispatch: __devDispatch,
        getActiveApi,
        // A specific workspace's dock, so a perf check can ask about panels in a
        // workspace that is not on screen.
        apiFor: getApiFor,
        session: useSession,
        markPaneSeen,
        roster: useRoster,
        // The org chart is laid out from this; a test needs to be able to stand
        // one up without spawning a CLI per member.
        groups: useAgentGroups,
        rosterFor,
        askUser: useAskUser,
        settings: useSettings,
        usage: useUsage
      }
    }
    registerSnippets()
    useUpdate.getState().init()
    void (async () => {
      await loadEnv()
      const settingsRead = await loadSettings()
      injectImportedFonts()
      applyTheme(getSettings().theme)
      window.api.setZoom(getSettings().uiScale || 1)
      await loadEditorKeymap()
      applyEditorKeymap(getSettings().editorKeymap)
      await keymap.load()
      const sessionsRead = await loadPersistedSessions()
      // Remove stored panel backgrounds nothing names any more (kind defaults
      // and every workspace's saved panes). Only when both files were actually
      // read: a missing or unreadable one would make every image it names look
      // unused.
      if (settingsRead && sessionsRead) collectBackgrounds()
      // Seed the pane-id counter above every id this machine has ever persisted.
      // It lives in localStorage (per renderer origin) while the ids live in
      // sessions.json (shared), so without this a fresh counter re-issues an id
      // whose pane state is still on disk and the new pane opens someone else's
      // conversation. New chat panes use a uuid; this covers terminals and any
      // pane created before that.
      bumpPaneSeq(allPersistedPaneIds(useSession.getState().sessions))
      // Settings are loaded — now restore any cloud session and start sync.
      void useAuth.getState().initAuth()
    })()
    window.addEventListener('keydown', keymap.handle, { capture: true })
    // riven's own MCP tools (agent → main → here): open files/panels, the confirm prompt, …
    const offMcp = registerMcpToolHandler()
    // Fire scheduled work when it comes due (예약 작업).
    startJobRunner()
    // Track every workspace's agent panes app-wide. This must NOT live in the
    // panels: the mounted set is LRU-bounded, and a pane going off screen would
    // otherwise take its status (and its very existence) with it.
    const offRoster = startRoster()
    const offTeams = startTeamSync()
    // CLI chat panes (services/clichat) feed the roster, notifications, the
    // ask queue and delegation from one app-level listener.
    const offCliChats = startCliChats()
    // The menu bar icon's list, from the roster just started.
    const offTray = startTrayFeed()
    // Remote control from a phone, when the user has turned it on (state/remote).
    const offRemote = startRemote()
    // Reflect Chromium browser navigation events into the tab chrome.
    const offBrowser = initBrowserEvents()
    // A focused browser view swallows keyboard; main forwards Cmd/Ctrl chords here
    // so global shortcuts (pane nav, new terminal, …) keep working while browsing.
    const offBrowserKey = window.api.browser.onKey((input) => {
      const synthetic = {
        key: input.key,
        code: input.code,
        metaKey: input.meta,
        ctrlKey: input.control,
        altKey: input.alt,
        shiftKey: input.shift,
        keyCode: 0,
        nativeEvent: { isComposing: false },
        preventDefault: () => {},
        stopPropagation: () => {}
      } as unknown as KeyboardEvent
      keymap.handle(synthetic)
    })
    // Peek the workspace ⌘N hints only while ⌘ is held.
    const onMetaDown = (e: KeyboardEvent): void => {
      if (e.metaKey || e.ctrlKey) useUI.getState().setMetaHeld(true)
    }
    const onMetaUp = (e: KeyboardEvent): void => {
      if (!e.metaKey && !e.ctrlKey) useUI.getState().setMetaHeld(false)
    }
    const onBlurMeta = (): void => useUI.getState().setMetaHeld(false)
    // Two different questions, and they used to be conflated.
    //
    // HIDDEN (minimised, another Space) means nobody can see the window, so
    // motion there is pure waste. Losing focus alone does not stop anything: with
    // two screens the window is in plain view while you work on the other one.
    const markVisibility = (): void => {
      document.body.classList.toggle('win-hidden', isPageHidden())
    }
    document.addEventListener('visibilitychange', markVisibility)
    markVisibility()
    window.addEventListener('keydown', onMetaDown, true)
    window.addEventListener('keyup', onMetaUp, true)
    window.addEventListener('blur', onBlurMeta)
    initFocusTracking()
    // ⌘W closes the innermost thing: a panel with tabs of its own (editor files,
    // DB consoles, browser tabs) closes its current tab, and only once it has
    // none left does the panel go. ⌘⌥W always closes the panel.
    // Read the active panel ONCE so closing can't cascade.
    const closePanel = (inner: boolean): void => {
      if (useUI.getState().assistantOpen && document.activeElement?.closest('.personal-assistant')) {
        useUI.getState().toggleAssistant()
        return
      }
      const api = getActiveApi()
      const active = api?.activePanel
      if (!api || !active) return
      if (inner && closeInnerTab(active.id, widForApi(api))) return
      if (confirmTerminalClose(active.id)) api.removePanel(active)
    }
    const offClose = window.api.menu.onCloseTab(() => closePanel(true))
    const offClosePanel = window.api.menu.onClosePanel(() => closePanel(false))
    // Presence for main's notification plan: is this window visible + focused,
    // which pane is on screen, and when the user last touched it. Reported on
    // every relevant transition plus a heartbeat, so main never reasons from a
    // stale picture.
    let lastActivity = Date.now()
    const reportPresence = (): void =>
      window.api.notify.presence({
        visible: !isPageHidden(),
        focused: document.hasFocus(),
        activePane: getActiveApi()?.activePanel?.id ?? null,
        at: lastActivity
      })
    const touched = (): void => {
      const now = Date.now()
      if (now - lastActivity < 2000) return
      lastActivity = now
      reportPresence()
    }
    window.addEventListener('focus', reportPresence)
    window.addEventListener('blur', reportPresence)
    document.addEventListener('visibilitychange', reportPresence)
    window.addEventListener('keydown', touched, true)
    window.addEventListener('mousedown', touched, true)
    const presenceBeat = setInterval(reportPresence, 30_000)
    reportPresence()
    // Click a desktop notification → focus that chat's workspace + pane.
    const offNotifyClick = window.api.notify.onClick((paneId) => {
      if (paneId.startsWith('float-reminder:') || paneId.startsWith('chat-assistant-global-')) {
        useUI.setState({ assistantOpen: true, floatCollapsed: false, floatTab: paneId.startsWith('float-reminder:') ? 'schedule' : 'chat' })
        return
      }
      const wid = widForPane(paneId)
      if (wid) useSession.getState().setActiveWorkspace(wid)
      setTimeout(() => getActiveApi()?.getPanel(paneId)?.api.setActive(), 80)
    })
    // Menu zoom (⌘0/⌘+/⌘-) → adjust + persist uiScale, then apply.
    const offZoom = window.api.onUiZoom((dir) => {
      const cur = getSettings().uiScale || 1
      const next =
        dir === 'reset'
          ? 1
          : Math.min(1.6, Math.max(0.7, Math.round((cur + (dir === 'in' ? 0.1 : -0.1)) * 10) / 10))
      useSettings.getState().set({ uiScale: next })
      window.api.setZoom(next)
    })
    return () => {
      window.removeEventListener('keydown', keymap.handle, { capture: true })
      offClose()
      offClosePanel()
      offZoom()
      offNotifyClick()
      window.removeEventListener('focus', reportPresence)
      window.removeEventListener('blur', reportPresence)
      document.removeEventListener('visibilitychange', reportPresence)
      window.removeEventListener('keydown', touched, true)
      window.removeEventListener('mousedown', touched, true)
      clearInterval(presenceBeat)
      offMcp()
      offRoster()
      offTeams()
      offCliChats()
      offTray()
      offRemote()
      offBrowser()
      offBrowserKey()
      window.removeEventListener('keydown', onMetaDown, true)
      window.removeEventListener('keyup', onMetaUp, true)
      window.removeEventListener('blur', onBlurMeta)
      document.removeEventListener('visibilitychange', markVisibility)
    }
  }, [])

  // A renderer overlay (settings/palette/quick panel/agent picker/the confirm prompt) paints
  // BEHIND the main-process browser views, so hide those views while one is up.
  const overlayOpen = useUI(
    (s) => s.settingsOpen || s.keybindingsOpen || !!s.palette || s.quickPanel || !!s.agentPicker || !!s.teamBind
  )
  const askOpen = useAskUser((s) => s.pending.some((r) => !r.chatKey))
  useEffect(() => {
    window.api.browser.hideAll(overlayOpen || askOpen)
  }, [overlayOpen, askOpen])

  return (
    <div className="app">
      <PanelGroup direction="horizontal" className="body" autoSaveId="riven:body">
        {showSidebar && (
        <Panel id="sidebar" order={1} defaultSize={19} minSize={8} maxSize={40} className="sidebar">
          <div className="sidebar-inner">
            {/* Sidebar top zone: traffic-light drag area + the "add panel" action
                (right-aligned), matching native. */}
            {/* Traffic-light drag strip, and nothing else. "패널 추가" used to
                live here, which made the sidebar open with three rows of chrome
                before any content — it is on the workspace's right-click menu
                now, where the thing it adds a panel TO already is. */}
            <div className="sidebar-head">
              <div className="sidebar-head-spacer" />
              {/* Hides the sidebar for more room to the dock; the same switch as the palette's. */}
              <button
                className="dock-topbar-icon"
                title={t('toolbar.toggleSidebar')}
                aria-label={t('toolbar.toggleSidebar')}
                aria-pressed
                onClick={() => useUI.getState().toggleSidebar()}
              >
                <PanelLeft size={14} />
              </button>
            </div>
            <PanelGroup direction="vertical" className="sidebar-stack" autoSaveId="riven:sidebar-stack">
              <Panel id="ws" order={1} defaultSize={34} minSize={12} className="sidebar-region">
                <WorkspaceTabs />
              </Panel>
              {usagePinned && (
                <>
                  <PanelResizeHandle className="resize-handle-h" />
                  <Panel id="usage" order={3} defaultSize={22} minSize={10} maxSize={50} className="sidebar-region">
                    <UsagePinned />
                  </Panel>
                </>
              )}
            </PanelGroup>
          </div>
        </Panel>
        )}
        {showSidebar && <PanelResizeHandle className="resize-handle-v" />}
        {/* One dockview workbench per open workspace; only the active is visible so
            switching projects never tears down running terminals. Closing dock
            panels never grows the sidebar (it's a separate panel). */}
        <Panel id="dock" order={2} className="dock-col">
          {/* Dock top bar (right zone): folder icon + workspace name + path on the
              left, today's cost on the right — matches native. When the sidebar is
              hidden its traffic-light drag zone is gone, so this bar reserves that
              space itself (else the macOS window buttons cover the workspace name). */}
          <div className={`dock-topbar${showSidebar ? '' : ' no-sidebar'}`}>
            {/* The sidebar's switch is in the sidebar's own head. With the sidebar
                hidden there is no such head, so the way back is here. */}
            {!showSidebar && (
              <button
                className="dock-topbar-icon"
                title={t('toolbar.toggleSidebar')}
                aria-label={t('toolbar.toggleSidebar')}
                aria-pressed={false}
                onClick={() => useUI.getState().toggleSidebar()}
              >
                <PanelLeft size={14} />
              </button>
            )}
            {activeWorkspace && (
              <span className="dock-topbar-ws">
                <Folder size={13} />
                <span className="dock-topbar-ws-name">{wsName}</span>
                <span className="dock-topbar-ws-path">{wsPath}</span>
              </span>
            )}
            <div className="dock-topbar-spacer" />
            {/* Dev servers and the script runner, up where the workspace is named;
                usage moved to the status bar so it can be read while working. */}
            <PortsWidget />
            {activeWorkspace && <ScriptRunner />}
            <button
              className="dock-topbar-icon"
              title={t('status.settingsTitle')}
              onClick={() => openSettings('general')}
            >
              <SettingsIcon size={14} />
            </button>
          </div>
          <div className="grid-host">
            {ready && openWorkspaces.length === 0 && (
              <div className="empty-hint center">{t('app.emptyHint')}</div>
            )}
            {openWorkspaces
              .filter((ws) => activated.includes(ws))
              .map((ws) => (
                <div
                  key={ws}
                  className="grid-layer"
                  style={{ display: ws === activeWorkspace ? 'block' : 'none' }}
                >
                  <ErrorBoundary label={pathOf(ws).split('/').pop()}>
                    <Workbench workspace={ws} />
                  </ErrorBoundary>
                </div>
              ))}
          </div>
        </Panel>
      </PanelGroup>

      <ErrorBoundary label={t('app.statusBarLabel')}>
        <StatusBar />
      </ErrorBoundary>
      <ImageLightbox />
      <SettingsModal />
      <CliUpdatePrompt />
      <Palette />
      <QuickPanel />
      <AgentPicker />
      <TeamBind />
      <AskUserModal />
      <ConfirmDialog />
      <RemotePairPrompt />
      <AgentWatch />
      <ErrorBoundary label={t('assistant.title')}>
        <PersonalAssistant />
      </ErrorBoundary>
    </div>
  )
}
