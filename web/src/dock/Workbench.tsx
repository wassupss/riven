import { useAgentGroups } from '../state/agentGroups'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DockviewReact, type DockviewReadyEvent, type IDockviewPanelProps } from 'dockview-react'
import { themeAbyss, type DockviewApi, type DockviewTheme } from 'dockview-core'
import GroupMeta from './GroupMeta'
import 'dockview-core/dist/styles/dockview.css'
import EditorPanel from './panels/EditorPanel'
import PreviewPanel from './panels/PreviewPanel'
import AgentGroupPanel from './panels/AgentGroupPanel'
import SchedulerPanel from './panels/SchedulerPanel'
import ExplorerPanel from './panels/ExplorerPanel'
import SearchPanel from './panels/SearchPanel'
import GitPanel from './panels/GitPanel'
import NotesPanel from './panels/NotesPanel'
import ApiClientPanel from './panels/ApiClientPanel'
import DbPanel from './panels/DbPanel'
import { dropCliChat } from '../state/cliChats'
import CliChatPanel, { type CliChatParams } from './panels/CliChatPanel'
import LauncherPanel from './panels/LauncherPanel'
import PrDiffPanel, { type PrDiffParams } from './panels/PrDiffPanel'
import TerminalPanel, { type TerminalParams } from './panels/TerminalPanel'
import PanelBgHost from './PanelBgHost'
import RivenTab from './RivenTab'
import ErrorBoundary from '../components/ErrorBoundary'
import { MIN_PANEL_WIDTH } from './registry'
import { useSession, flushSessionSaveSync, clearPaneState, setPaneState, workspaceName } from '../state/session'
import {
  setActiveApi,
  getActiveApi,
  registerApiWorkspace,
  unregisterApiWorkspace,
  nextPaneId,
  bumpPaneSeq
} from './registry'
import { useT } from '../i18n'
import { HostScope } from '../lib/hostWindow'
import { keymap } from '../keybindings/keys'

type SavedLayout = Parameters<DockviewApi['fromJSON']>[0]

// Drop only the panels whose component is no longer known (e.g. an old in-dock
// 'explorer', or a chat/team panel not yet ported) and keep the rest of the
// layout, mirroring native's per-node skip (Dock.swift buildNode). Returns the
// pruned layout, or null when nothing survives. All-or-nothing wipe was the
// cause of "one unknown panel loses the whole workspace layout".
function pruneUnknownComponents(
  saved: SavedLayout,
  known: Set<string>
): { layout: SavedLayout | null; removed: string[] } {
  // Deep clone so we never mutate the persisted store object.
  const layout = structuredClone(saved) as {
    panels?: Record<string, { contentComponent?: string }>
    grid?: { root?: GridNode }
    activeGroup?: string
    floatingGroups?: Array<{ data?: LeafData }>
    popoutGroups?: unknown[]
  }
  type LeafData = { views?: string[]; activeView?: string; id?: string }
  type GridNode = { type: 'branch' | 'leaf'; data: GridNode[] | LeafData; size?: number }

  const panels = layout.panels ?? {}
  const dead = new Set(
    Object.keys(panels).filter((id) => !known.has(panels[id]?.contentComponent ?? ''))
  )
  if (dead.size === 0) return { layout: saved, removed: [] }
  for (const id of dead) delete panels[id]

  const walk = (node: GridNode | undefined): GridNode | null => {
    if (!node) return null
    if (node.type === 'leaf') {
      const d = node.data as LeafData
      d.views = (d.views ?? []).filter((v) => !dead.has(v))
      if (d.activeView && dead.has(d.activeView)) d.activeView = d.views[0]
      return d.views.length ? node : null
    }
    const children = (node.data as GridNode[]).map(walk).filter(Boolean) as GridNode[]
    if (children.length === 0) return null
    node.data = children
    return node
  }

  const root = walk(layout.grid?.root)
  if (!root) return { layout: null, removed: [...dead] }
  if (layout.grid) layout.grid.root = root

  // Drop floating groups that lost all their panels; popout groups aren't
  // reliably restorable, so drop any that referenced a dead panel outright.
  if (Array.isArray(layout.floatingGroups)) {
    layout.floatingGroups = layout.floatingGroups.filter((g) => {
      const d = g?.data as LeafData | undefined
      if (!d) return false
      d.views = (d.views ?? []).filter((v) => !dead.has(v))
      if (d.activeView && dead.has(d.activeView)) d.activeView = d.views[0]
      return d.views.length > 0
    })
  }
  return { layout: layout as SavedLayout, removed: [...dead] }
}

// Where a popped-out group's document lives, for both the dev server
// (http://localhost:5173/popout.html) and the packaged app
// (file://…/out/renderer/popout.html).
//
// The workspace rides on the query string rather than being set on the window
// afterwards, because dockview only hands us the new Window for a popout WE
// open — one restored from a saved layout is opened by dockview itself. The url
// is serialized with the group, so the name survives a restart. Main reads it
// back and titles the window.
function popoutUrlFor(name: string): string {
  const u = new URL('popout.html', window.location.href)
  if (name) u.searchParams.set('ws', name)
  return u.href
}

// Never lay a dock out at zero size.
//
// A workspace that is not on screen is display:none, and dockview 7.0.2's shell
// watches its element with a ResizeObserver that — unlike its grid's — has no
// "am I hidden" check. Hiding a workspace therefore laid its whole dock out at
// 0×0, which clamps every group to its 100px minimum and parks every panel's
// content at 0×0. dockview defers that work to the next animation frame, and a
// background window's frames are throttled, so the collapse could land AFTER the
// workspace was shown again: a dock of tab strips over blank space, even with
// agents running in it. The shell still records the zero, so the next real size
// differs and lays out normally.
function ignoreZeroShellLayout(api: DockviewApi): void {
  const shell = (api as unknown as { component?: { _shellManager?: { layout: (w: number, h: number) => void } } })
    .component?._shellManager
  if (!shell || typeof shell.layout !== 'function') return
  const layout = shell.layout.bind(shell)
  shell.layout = (w, h) => {
    if (w < 1 || h < 1) return
    layout(w, h)
  }
}

function isTeamMember(wid: string, chatKey: string): boolean {
  return (useAgentGroups.getState().byWorkspace[wid] ?? []).some((g) =>
    g.members.some((m) => m.chatKey === chatKey)
  )
}

// dockview's abyss theme with room between groups. The number is --dock-gap in
// styles.css: the space between two cards equals the space round the dock.
const rivenTheme: DockviewTheme = { ...themeAbyss, gap: 8 }

export default function Workbench({ workspace }: { workspace: string }): JSX.Element {
  const t = useT()
  const apiRef = useRef<DockviewApi | null>(null)
  const activeWorkspace = useSession((s) => s.activeWorkspace)
  const wsNames = useSession((s) => s.names)
  // A popped-out panel is still one workspace's panel; with several open you
  // cannot tell which window belongs to which project without this.
  const popoutUrl = useMemo(() => popoutUrlFor(workspaceName(workspace, wsNames)), [workspace, wsNames])
  const patch = useSession((s) => s.patch)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Last persisted panel count — a change means a structural edit (open/close),
  // which we persist immediately instead of debouncing (see onDidLayoutChange).
  const lastPanelCount = useRef(-1)
  // Becomes true once onReady has restored (or defaulted) this workspace's layout.
  // Before that a 0-panel report is a transient mount artifact and must NOT persist;
  // after it, 0 panels means the user genuinely closed everything and we DO persist.
  const restoredRef = useRef(false)
  const disposers = useRef<Array<{ dispose: () => void }>>([])
  const [empty, setEmpty] = useState(false)

  const components = useMemo(() => {
    // Wrap every panel in its own ErrorBoundary so a single panel's render/mount
    // crash shows an inline error INSTEAD of blanking the whole workspace dock.
    // HostScope: popups a panel opens render in the window the panel is drawn in
    // (a popped-out group is a separate window; see lib/hostWindow).
    // PanelBgHost: the panel's background image (its own, else its kind's
    // default), as CSS variables on a display: contents host; turning it on or
    // off is a CSS change, no panel remounts.
    const boxed = (label: string, props: IDockviewPanelProps, node: JSX.Element): JSX.Element => (
      <HostScope>
        <PanelBgHost kind={label} workspace={workspace} panelId={props.api.id}>
          <ErrorBoundary label={label}>{node}</ErrorBoundary>
        </PanelBgHost>
      </HostScope>
    )
    return {
      editor: (props: IDockviewPanelProps) => boxed('editor', props, <EditorPanel workspace={workspace} />),
      preview: (props: IDockviewPanelProps) =>
        boxed('preview', props, <PreviewPanel workspace={workspace} api={props.api} />),
      search: (props: IDockviewPanelProps<{ root?: string }>) =>
        boxed('search', props, <SearchPanel workspace={workspace} params={props.params} />),
      git: (props: IDockviewPanelProps<{ root?: string }>) =>
        boxed('git', props, <GitPanel workspace={workspace} params={props.params} />),
      notes: (props: IDockviewPanelProps) => boxed('notes', props, <NotesPanel workspace={workspace} />),
      api: (props: IDockviewPanelProps) => boxed('api', props, <ApiClientPanel />),
      db: (props: IDockviewPanelProps) => boxed('db', props, <DbPanel />),
      agentgroup: (props: IDockviewPanelProps) => boxed('agentgroup', props, <AgentGroupPanel workspace={workspace} />),
      scheduler: (props: IDockviewPanelProps) => boxed('scheduler', props, <SchedulerPanel workspace={workspace} />),
      explorer: (props: IDockviewPanelProps<{ root?: string }>) =>
        boxed('explorer', props, <ExplorerPanel workspace={workspace} params={props.params} />),
      chat: (
        props: IDockviewPanelProps<{
          chatKey: string
          pinnedTitle?: string
          agent?: string
          root?: string
        }>
      ) =>
        boxed(
          'chat',
          props,
          <CliChatPanel workspace={workspace} params={props.params} api={props.api} />
        ),
      // Panes opened by the experimental command before CLI chats were chat
      // panes (clichat-<id>): still restored.
      clichat: (props: IDockviewPanelProps<CliChatParams>) =>
        boxed('clichat', props, <CliChatPanel workspace={workspace} params={props.params} api={props.api} />),
      prdiff: (props: IDockviewPanelProps<PrDiffParams>) =>
        boxed('prdiff', props, <PrDiffPanel params={props.params} />),
      terminal: (props: IDockviewPanelProps<TerminalParams>) =>
        boxed('terminal', props, <TerminalPanel workspace={workspace} params={props.params} api={props.api} />),
      launcher: (props: IDockviewPanelProps<{ root?: string }>) =>
        boxed('launcher', props, <LauncherPanel workspace={workspace} api={props.api} params={props.params} />)
    }
  }, [workspace])

  const buildDefault = useCallback((api: DockviewApi) => {
    // A new/empty workspace opens a launcher (pick the first panel) instead of
    // defaulting to a terminal — the user chooses what goes here.
    api.addPanel({
      id: `launcher-${nextPaneId()}`,
      component: 'launcher',
      title: t('title.launcher'),
      renderer: 'always'
    })
  }, [t])

  const onReady = useCallback(
    (event: DockviewReadyEvent) => {
      const api = event.api
      apiRef.current = api
      registerApiWorkspace(api, workspace) // so tab headers can resolve their workspace
      // Keep every column readable — but only while they still FIT.
      //
      // A flat floor looked right and was worse: a layout that already had more
      // columns than the floor allows pushed most of them off the right edge,
      // where dockview does not scroll and nothing could reach them. So the
      // floor applies when the dock can honour it, and is released when it
      // cannot; new panels open as tabs rather than columns once there is no
      // room (see registry.placement), which is what stops a dock getting into
      // that state in the first place.
      const applyFloors = (): void => {
        const fits = api.groups.length * MIN_PANEL_WIDTH <= (api.width || 0)
        for (const group of api.groups) {
          group.api.setConstraints({ minimumWidth: fits ? MIN_PANEL_WIDTH : 0 })
        }
      }
      api.onDidAddGroup(applyFloors)
      api.onDidRemoveGroup(applyFloors)
      api.onDidLayoutChange(applyFloors)
      applyFloors()
      ignoreZeroShellLayout(api)
      // onReady fires once per dockview INSTANCE. Refs survive a StrictMode
      // remount (and a renderer reload remounts too), so a stale `restoredRef`
      // from the previous instance made tryRestore() bail out — the new dock never
      // got fromJSON and every panel vanished on ⌘R. Reset it per instance.
      restoredRef.current = false

      // KNOWN is derived from the live component registry so it can never drift
      // out of sync (the old hardcoded list omitted 'git', wiping any
      // layout that contained them). Unknown panels are pruned per-node instead
      // of discarding the whole layout.
      const KNOWN = new Set(Object.keys(components))
      const restore = (): void => {
        const saved = useSession.getState().sessions[workspace]?.dockLayout
        let restored = false
        if (saved) {
          const { layout } = pruneUnknownComponents(saved as SavedLayout, KNOWN)
          if (layout) {
            try {
              api.fromJSON(layout)
              bumpPaneSeq(api.panels.map((p) => p.id))
              restored = api.panels.length > 0
            } catch {
              restored = false
            }
          }
        }
        if (!restored) buildDefault(api)
        setEmpty(api.panels.length === 0)
        restoredRef.current = true
      }
      // Restore ONLY once the dock has a real size. On a cold start the dockview's
      // onReady can fire before the flex layout has sized its container (0×0);
      // fromJSON into a 0×0 dock mangles group positions — panels pile at the top
      // and become unusable. Wait for a non-zero size (retry a few frames, then
      // restore anyway as a backstop).
      let tries = 0
      const tryRestore = (): void => {
        if (restoredRef.current) return
        if ((api.width > 0 && api.height > 0) || tries++ >= 30) restore()
        else requestAnimationFrame(tryRestore)
      }
      tryRestore()

      if (workspace === useSession.getState().activeWorkspace) setActiveApi(api)
      disposers.current.push(api.onDidLayoutChange(() => healRef.current?.()))

      // App shortcuts listen on main's window, and a key pressed in a popped-out
      // group's window never reaches it. Give each popout the same handler.
      const popWins = new Set<Window>()
      disposers.current.push(
        api.onDidAddPopoutGroup(({ window: w }) => {
          popWins.add(w)
          w.addEventListener('keydown', keymap.handle, { capture: true })
        }),
        api.onDidRemovePopoutGroup(({ window: w }) => {
          popWins.delete(w)
          w.removeEventListener('keydown', keymap.handle, { capture: true })
        }),
        {
          dispose: () => {
            for (const w of popWins) w.removeEventListener('keydown', keymap.handle, { capture: true })
            popWins.clear()
          }
        }
      )

      // Kill a terminal's PTY session only when its panel is actually removed
      // (user close) — NOT on renderer reload, so sessions survive ⌘R.
      disposers.current.push(
        api.onDidRemovePanel((panel) => {
          if (panel.id.startsWith('term-')) {
            window.api.pty.kill(panel.id)
            // A terminal's pane state now holds the CLI session it was in, so a
            // closed terminal has to forget it — otherwise the record outlives
            // the pane, and "closed" would not mean closed.
            clearPaneState(workspace, panel.id)
          } else if (panel.id.startsWith('clichat-')) {
            window.api.cliChat.stop(panel.id)
            dropCliChat(panel.id)
            clearPaneState(workspace, panel.id)
          } else if (panel.id.startsWith('chat-')) {
            window.api.cliChat.stop(panel.id)
            dropCliChat(panel.id)
            // A team member's pane is the member's desk, not a throwaway chat:
            // what it did is the team's work, and the org chart reopens it
            // (reopenChat). So its conversation — session id, transcript,
            // model, persona — is kept. Any other chat closed is simply gone.
            // A member dropped from its team later is cleaned up then (see
            // state/workspaceCleanup).
            if (!isTeamMember(workspace, panel.id)) clearPaneState(workspace, panel.id)
          } else if (useSession.getState().sessions[workspace]?.panes?.[panel.id]?.bg !== undefined) {
            // Other kinds keep no conversation, but a background picked for the
            // panel is its own: a closed panel's goes with it (a singleton like
            // 'git' reopened later starts from its kind's default), and the
            // image becomes collectable.
            setPaneState(workspace, panel.id, { bg: undefined })
          }
          // A pure close does NOT reliably fire onDidLayoutChange in dockview, so the
          // debounced/structural save below can miss it and the closed panel revives
          // on restart (this is the "agent group comes back" bug). Persist the post-
          // removal layout here too — null when the last panel is gone. Guard on
          // restore + active workspace so teardown/switch transients can't clobber.
          if (workspace === useSession.getState().activeWorkspace && restoredRef.current) {
            // Exclude the just-removed panel in case dockview hasn't pruned api.panels
            // yet, so closing the LAST panel is correctly detected as empty.
            const remaining = api.panels.filter((p) => p.id !== panel.id).length
            lastPanelCount.current = remaining
            // NEVER persist an empty layout. A renderer reload (⌘R) tears the dock
            // down panel-by-panel, and saving the 0-panel state on the last removal
            // wiped the workspace's layout. An intentionally emptied dock re-opens
            // the launcher anyway, so "empty" is never a state worth storing.
            if (remaining > 0) {
              patch(workspace, { dockLayout: api.toJSON() })
              flushSessionSaveSync()
            }
          }
        })
      )

      // Persist layout changes. Cosmetic changes (resize/move) are debounced;
      // STRUCTURAL changes (a panel opened/closed) persist immediately, so a hard
      // renderer reload right after a close can't resurrect the just-closed panel
      // (a debounced save would be dropped by the reload before it fired).
      disposers.current.push(
        api.onDidLayoutChange(() => {
          setEmpty(api.panels.length === 0)
          // Closing the last panel drops back to the launcher (same UI as adding a
          // panel), instead of a separate empty-state screen.
          if (api.panels.length === 0 && restoredRef.current) buildDefault(api)
          const save = (): void => {
            // Only the active (visible) workspace persists its layout. A hidden
            // dockview can momentarily report a degenerate/empty layout; saving it
            // would clobber the good one (this lost terminals on restart).
            if (workspace !== useSession.getState().activeWorkspace) return
            // A 0-panel layout is only real once we've restored; before that it's a
            // transient mount artifact. After restore, an empty layout means the
            // user closed everything and MUST persist (else the old panels revive).
            if (api.panels.length === 0) return // never store an empty dock (see above)
            patch(workspace, { dockLayout: api.toJSON() })
          }
          const count = api.panels.length
          const structural = count !== lastPanelCount.current
          lastPanelCount.current = count
          if (saveTimer.current) clearTimeout(saveTimer.current)
          if (structural) {
            saveTimer.current = null
            save()
            // A panel opened/closed: force the snapshot to disk NOW so the change
            // survives even if the app quits before the debounced write fires
            // (this is why closed agent-group panes were coming back on restart).
            // Also flush an empty layout — closing the LAST panel must be durable.
            if (workspace === useSession.getState().activeWorkspace && restoredRef.current)
              flushSessionSaveSync()
          } else {
            saveTimer.current = setTimeout(save, 500)
          }
        })
      )
    },
    [workspace, buildDefault, patch, components]
  )

  // Point the registry at the active workspace's api.
  useEffect(() => {
    if (workspace === activeWorkspace && apiRef.current) setActiveApi(apiRef.current)
  }, [activeWorkspace, workspace])

  // Keep the dock the size of the space it has.
  //
  // dockview writes a pixel height onto its own root (style="height: 995px") and
  // recalculates it from its own ResizeObserver. An inactive workspace is
  // display:none, so while it is hidden its container measures 0 and any size
  // change the window makes in the meantime is one dockview never sees — the
  // stale pixel height comes back with it, leaving a strip of dead space above
  // the status bar until something else forces a relayout. Measuring the
  // wrapper ourselves and pushing the size in is the cheap, always-correct
  // version: a no-op when the numbers already agree.
  const hostRef = useRef<HTMLDivElement>(null)
  // The "does the dock still fill its space" check, for the layout-change
  // listener registered in onReady (which runs before this effect has a host).
  const healRef = useRef<(() => void) | null>(null)
  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    // Whether the panel groups actually reach the edges of the space. The dock
    // was seen stopping short of the status bar — a band of nothing under every
    // panel — while believing it was the right size, so the size it reports
    // (api.height) cannot be the test; what is on screen is.
    const fills = (hb: DOMRect): boolean => {
      let bottom = 0
      let right = 0
      for (const g of host.querySelectorAll('.dv-groupview')) {
        const r = g.getBoundingClientRect()
        if (r.height < 1) continue
        bottom = Math.max(bottom, r.bottom)
        right = Math.max(right, r.right)
      }
      return bottom === 0 || (hb.bottom - bottom <= 1 && hb.right - right <= 1)
    }
    // Healing lays out again, which reports a layout change, which checks again:
    // bounded, so a layout that can never fill (minimum sizes) cannot spin.
    let heals = 0
    // The dock starts on a whole pixel. The sidebar's width is a percentage, so this
    // element would otherwise begin on a fraction of one, and every card's 1px edge
    // would be painted across two pixels on some sides and one on others. The
    // offset is measured from the parent (which this element's own margin does not
    // move), so setting it cannot feed back into itself.
    const snap = (): void => {
      const parent = host.parentElement
      if (!parent) return
      const pb = parent.getBoundingClientRect()
      if (pb.width < 1) return
      const gap = parseFloat(getComputedStyle(host).getPropertyValue('--dock-gap')) || 0
      const off = (edge: number): string => `${(Math.round(edge + gap) - (edge + gap)).toFixed(3)}px`
      const x = off(pb.left)
      const y = off(pb.top)
      if (host.style.getPropertyValue('--dock-snap-x') !== x) host.style.setProperty('--dock-snap-x', x)
      if (host.style.getPropertyValue('--dock-snap-y') !== y) host.style.setProperty('--dock-snap-y', y)
      // And it is a whole number of pixels wide and tall. With a UI zoom other
      // than 1 the space is a fraction of a pixel across; dockview sizes itself
      // from the rounded figure, so its last card ran up to half a pixel past
      // this element, which clips: the outer edge of the rightmost (or lowest)
      // card was cut. Rounded down, with a hair of allowance for a whole size
      // that measures just under itself.
      const size = (from: number, to: number): string => `${Math.max(0, Math.floor(to - gap - Math.round(from + gap) + 0.05))}px`
      const w = size(pb.left, pb.right)
      const h = size(pb.top, pb.bottom)
      if (host.style.getPropertyValue('--dock-snap-w') !== w) host.style.setProperty('--dock-snap-w', w)
      if (host.style.getPropertyValue('--dock-snap-h') !== h) host.style.setProperty('--dock-snap-h', h)
    }
    const sync = (force = false): void => {
      snap()
      const api = apiRef.current
      if (!api) return
      const hb = host.getBoundingClientRect()
      const { width, height } = hb
      // A hidden workspace measures 0×0; laying a dock out at zero is what
      // mangles group positions, so leave it until it is on screen again.
      if (width < 1 || height < 1) return
      const w = Math.round(width)
      const h = Math.round(height)
      // Forced on the way back on screen: panels rendered "always" sit in an
      // overlay positioned from their group's box, and a group whose box ends up
      // where it was never re-positions them — their content stays at 0×0, a
      // dock of tab strips over blank space.
      if (force || api.width !== w || api.height !== h) {
        api.layout(w, h, force)
        return
      }
      if (fills(hb)) {
        heals = 0
        return
      }
      if (heals++ < 3) api.layout(w, h, true)
    }
    const ro = new ResizeObserver(() => sync())
    ro.observe(host)
    if (host.parentElement) ro.observe(host.parentElement)
    // Checked again whenever something could have left it short: the layout
    // changed, or the window came back (a resize that happened while it was
    // minimised or on another Space is not always delivered as one).
    let pending = 0
    const soon = (): void => {
      if (pending) return
      pending = requestAnimationFrame(() => {
        pending = 0
        sync()
      })
    }
    healRef.current = soon
    window.addEventListener('focus', soon)
    document.addEventListener('visibilitychange', soon)
    const offVis = window.api.win.onVisibility(soon)
    // Back from sleep, or the displays rearranged (a screen that went dark
    // overnight): the same full relayout a workspace switch does — which is
    // what made the band under the panels go away when it was left there.
    let wakeTimer: ReturnType<typeof setTimeout> | undefined
    const offWake = window.api.onSystemResumed(() => {
      sync(true)
      clearTimeout(wakeTimer)
      wakeTimer = setTimeout(() => sync(true), 600)
    })
    // Becoming visible is not a resize of this element in every case (the parent
    // flips display), so re-check on the frame after it is shown too — and once
    // more after dockview's own deferred resize handling has run.
    const raf = requestAnimationFrame(() => sync(true))
    const late = setTimeout(() => sync(true), 250)
    return () => {
      ro.disconnect()
      cancelAnimationFrame(raf)
      cancelAnimationFrame(pending)
      clearTimeout(late)
      if (healRef.current === soon) healRef.current = null
      window.removeEventListener('focus', soon)
      document.removeEventListener('visibilitychange', soon)
      offVis()
      offWake()
      clearTimeout(wakeTimer)
    }
  }, [activeWorkspace])

  // On real workspace close, dockview disposes WITHOUT firing onDidRemovePanel,
  // so the per-panel PTY kill above never runs and shells/agents orphan. Kill
  // this workspace's PTYs on unmount — but only when the workspace is genuinely
  // gone (closeWorkspace removed it from openWorkspaces before this unmount);
  // skip StrictMode/HMR transient remounts, which keep it open, so ⌘R still
  // preserves sessions.
  useEffect(() => {
    return () => {
      // FLUSH (not cancel) a pending debounced layout save before teardown. A
      // panel close/move made in the last 500ms would otherwise be lost when an
      // HMR reload / StrictMode remount cancels the timer, and the just-closed
      // panel would reappear on restore. Only persist a still-open, active,
      // non-empty workspace's layout (same guards as the debounced save).
      unregisterApiWorkspace(workspace)
      if (saveTimer.current) {
        clearTimeout(saveTimer.current)
        saveTimer.current = null
        const cur = apiRef.current
        if (
          cur &&
          useSession.getState().openWorkspaces.includes(workspace) &&
          workspace === useSession.getState().activeWorkspace &&
          cur.panels.length > 0
        ) {
          try {
            patch(workspace, { dockLayout: cur.toJSON() })
          } catch {
            /* api may already be tearing down */
          }
        }
      }
      // Always drop our dockview listeners so a disposed api can never receive a
      // late layout-change and call patch() on a stale workspace.
      for (const d of disposers.current) d.dispose()
      disposers.current = []
      if (useSession.getState().openWorkspaces.includes(workspace)) return
      const api = apiRef.current
      if (!api) return
      // This dockview is about to be disposed. If the registry still points at
      // it, clear it so global actions (⌘T / toolbar "new terminal") can't call
      // into a disposed api and throw once the last workspace is closed.
      if (getActiveApi() === api) setActiveApi(null)
      for (const p of api.panels) {
        if (p.id.startsWith('term-')) window.api.pty.kill(p.id)
        else if (p.id.startsWith('chat-')) {
          window.api.cliChat.stop(p.id)
        } else if (p.id.startsWith('clichat-')) window.api.cliChat.stop(p.id)
      }
    }
  }, [workspace])

  return (
    <div className="workbench-wrap" ref={hostRef}>
      <DockviewReact
        className="workbench"
        // Resolved against THIS document, not the site root. dockview's default
        // is the absolute path '/popout.html', which is right for a web app but
        // points at the filesystem root under the packaged app's file:// origin
        // — the pop-out window then opens on a url that cannot load.
        popoutUrl={popoutUrl}
        theme={rivenTheme}
        rightHeaderActionsComponent={GroupMeta}
        defaultRenderer="always"
        defaultTabComponent={RivenTab}
        components={components}
        onReady={onReady}
      />
      {/* No bespoke empty state: closing every panel re-opens the launcher, so the
          "nothing open" screen is exactly the same picker as adding a new panel. */}
    </div>
  )
}
