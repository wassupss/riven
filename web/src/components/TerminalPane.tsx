import { useEffect, useRef, useState } from 'react'
import type { DockviewPanelApi } from 'dockview-core'
import { GhosttyTerm, type GhosttyTheme } from '../lib/ghostty/GhosttyTerm'
import type { Vt } from '../shared/ghostty/vt'
import { loadGhostty } from '../lib/ghosttyEngine'
import { ChevronUp, ChevronDown, X, Loader2 } from 'lucide-react'
import {
  registerPaneFocuser,
  registerPaneClearer,
  setFocusRegion,
  paneFocusRequested,
  clearPaneFocusRequest
} from '../keybindings/focus'
import { useT } from '../i18n'
import { useSettings, getSettings } from '../state/settings'
import { usePanelBgOn } from '../dock/PanelBgHost'

// The terminal palette derives from the active app theme (CSS vars) so the
// terminal is part of the same visual system and recolors on theme switch —
// instead of a stale saved color floating on a mismatched panel background.
function terminalTheme(): GhosttyTheme {
  const s = getComputedStyle(document.documentElement)
  const v = (n: string, f: string): string => s.getPropertyValue(n).trim() || f
  const bg = v('--bg', '#101113')
  const fg = v('--fg', '#e3e5ea')
  const dim = v('--fg-dim', '#868d98')
  const accent = v('--accent', '#ff7847')
  const light = document.documentElement.dataset.themeMode === 'light'
  // Dark mode uses cmux's terminal colors: with no Ghostty theme configured
  // cmux applies Ghostty's "Apple System Colors" palette in dark mode, so text
  // reads the same as in cmux. The background stays the app's --bg. Light mode
  // keeps the app-derived palette, since these colors assume a dark background.
  if (!light) {
    return {
      background: bg,
      foreground: '#ffffff',
      cursor: accent,
      cursorAccent: bg,
      selectionBackground: '#3f638b',
      black: '#1a1a1a',
      red: '#cc372e',
      green: '#26a439',
      yellow: '#cdac08',
      blue: '#0869cb',
      magenta: '#9647bf',
      cyan: '#479ec2',
      white: '#98989d',
      brightBlack: '#464646',
      brightRed: '#ff453a',
      brightGreen: '#32d74b',
      brightYellow: '#ffd60a',
      brightBlue: '#0a84ff',
      brightMagenta: '#bf5af2',
      brightCyan: '#76d6ff',
      brightWhite: '#ffffff'
    }
  }
  return {
    background: bg,
    foreground: fg,
    cursor: accent,
    cursorAccent: bg,
    selectionBackground: light ? 'rgba(0, 0, 0, 0.14)' : 'rgba(255, 255, 255, 0.16)',
    black: '#2a2e35',
    red: v('--danger', '#e5534b'),
    green: v('--success', '#4cc38a'),
    yellow: v('--warning', '#e2b053'),
    blue: v('--info', '#5eb1ef'),
    magenta: v('--accent-2', '#a18fff'),
    cyan: '#3ec5b7',
    white: dim,
    brightBlack: '#5a616b',
    brightRed: '#ff6b63',
    brightGreen: '#6ad39b',
    brightYellow: '#f0c56a',
    brightBlue: '#7cc4f5',
    brightMagenta: '#b9a9ff',
    brightCyan: '#5fd6c9',
    brightWhite: fg
  }
}

export interface TerminalPaneProps {
  sessionKey: string
  onWrite?: (id: string, data: string) => void
  panelApi?: DockviewPanelApi
  cwd: string
  shell?: string
  args?: string[]
  paneId?: number
  initialCommand?: string
  // CLAUDE_CONFIG_DIR for this workspace's Claude account profile, so a `claude`
  // run in this terminal is the same account as the workspace's native chat.
  configDir?: string
  onReady?: (ptyId: string) => void
  onFocus?: () => void
}

// Delay before a hidden+idle terminal releases its renderer.
const VIRTUALIZE_DELAY_MS = 4000

// Cooperative write scheduler budget. Writing every PTY chunk straight into
// the terminal lets a flood (build logs, `yes`, a runaway agent) pin the
// renderer thread: parsing and painting share it with input. Chunks are
// drained in slices bounded by time and yield between slices via
// MessageChannel — a posted macrotask isn't clamped like a nested setTimeout(0)
// (~4ms) yet still lets input/paint run first.
const DRAIN_BUDGET_MS = 8
const MAX_WRITES_PER_DRAIN = 8
// The renderer's queue is bounded, but it is not where backpressure lives: main
// stops sending (and pauses the PTY) once this much is un-acked, so the queue
// can only reach this size if the ack path itself is broken.
const BACKLOG_CAP_CHARS = 4 * 1024 * 1024

export default function TerminalPane({
  sessionKey,
  onWrite = window.api.pty.write,
  panelApi,
  cwd,
  paneId,
  initialCommand,
  configDir,
  onReady,
  onFocus
}: TerminalPaneProps): JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null)
  const onReadyRef = useRef(onReady)
  onReadyRef.current = onReady
  const onFocusRef = useRef(onFocus)
  onFocusRef.current = onFocus
  const searchRef = useRef<Pick<GhosttyTerm, 'findNext' | 'findPrevious' | 'clearDecorations'> | null>(null)
  const refocusRef = useRef<(() => boolean) | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  // Until main hands back this session's model, the pane is an empty rectangle.
  // Say that it is loading rather than looking broken.
  const [restoring, setRestoring] = useState(true)
  const t = useT()
  const [query, setQuery] = useState('')
  // Does this terminal's panel show a background image (dock/PanelBgHost)?
  // Only then is the canvas the see-through kind, and only a flip swaps it.
  const bgOn = usePanelBgOn()
  const bgOnRef = useRef(bgOn)
  bgOnRef.current = bgOn
  const setTermBgRef = useRef<((on: boolean) => void) | null>(null)
  useEffect(() => {
    setTermBgRef.current?.(bgOn)
  }, [bgOn])

  useEffect(() => {
    const container = containerRef.current
    const win = container?.ownerDocument.defaultView
    if (!container || !win || !panelApi) return
    let frame = 0
    const cancel = (): void => win.cancelAnimationFrame(frame)
    const requestFocus = (): void => {
      cancel()
      const deadline = performance.now() + 3000
      const attempt = (): void => {
        if (!panelApi.isActive || !container.getClientRects().length || performance.now() >= deadline) return
        if (!refocusRef.current?.()) frame = win.requestAnimationFrame(attempt)
      }
      frame = win.requestAnimationFrame(attempt)
    }
    const active = panelApi.onDidActiveChange(({ isActive }) => {
      if (isActive) requestFocus()
      else cancel()
    })
    // A chat already selected in the dock can switch into its CLI terminal.
    if (paneId == null && panelApi.isActive) requestFocus()
    win.addEventListener('pointerdown', cancel, true)
    return () => {
      cancel()
      active.dispose()
      win.removeEventListener('pointerdown', cancel, true)
    }
  }, [panelApi, paneId])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    // --- terminal lifecycle (creatable/disposable independently of the PTY) ----
    // The PTY and the authoritative screen live in main and survive; only the
    // renderer-side terminal (canvas + scrollback) is virtualized. Returns a
    // teardown that disposes the renderer but leaves the PTY running. Remounting
    // asks main for a snapshot of its model, so nothing here is ever persisted.
    // The scroll position lives in the wasm terminal, so a display:none hide
    // cannot lose it.
    let teardown: (() => void) | null = null
    let liveTerm: GhosttyTerm | null = null

    // The libghostty-vt wasm, loaded once per window before the first mount.
    let ghostty: Vt | null = null

    const mountTerminal = (vt: Vt): (() => void) => {
      const cfg = getSettings()
      const term = new GhosttyTerm(vt, {
        fontFamily: cfg.terminalFontFamily,
        fontSize: cfg.terminalFontSize,
        cursorBlink: cfg.terminalCursorBlink,
        cursorStyle: cfg.terminalCursorStyle,
        scrollback: Math.max(200, cfg.terminalScrollback),
        theme: terminalTheme(),
        // A panel background image shows through the default background.
        transparentBg: bgOnRef.current
      })
      liveTerm = term
      // A no-op unless it flips (the options proxy skips equal values).
      setTermBgRef.current = (on) => {
        term.options.transparentBg = on
      }
      // Dev/e2e only: the smoke harness (scripts/e2e-terminal-smoke.mjs) reads the
      // terminal through here, since the canvas leaves no text in the DOM.
      if (import.meta.env.DEV) {
        const w = window as unknown as { __rivenTerms?: Record<string, GhosttyTerm> }
        ;(w.__rivenTerms ??= {})[sessionKey] = term
      }
      searchRef.current = term
      refocusRef.current = () => term.focus()

      // Defer term.open() until the pane actually has size. A 0-size container (a
      // stacked/background dock panel, or before dockview lays it out) has no
      // grid to measure. We open on the first non-zero size instead; until then
      // main holds the bytes (see reportVisible).
      let opened = false
      // Focus a freshly opened pane. Not a plain term.focus(): dockview keeps a
      // new panel's overlay at visibility:hidden for a frame or two after it is
      // laid out, and focus given to a hidden element is dropped on the spot.
      // So keep trying each frame until the caret is really in here, and give
      // up if the user has put it somewhere else in the meantime. The request is
      // only cleared once settled: if this terminal is torn down before then, the
      // remounted one picks the request up again.
      let focusRaf = 0
      const claimFocus = (): void => {
        if (paneId == null || !paneFocusRequested(paneId)) return
        const a = document.activeElement
        if (!container.contains(a) && (!a || a === document.body)) {
          if (container.checkVisibility({ visibilityProperty: true })) term.focus()
          if (!container.contains(document.activeElement)) {
            focusRaf = requestAnimationFrame(claimFocus)
            return
          }
        }
        clearPaneFocusRequest(paneId)
      }
      // Returns true only on the call that actually opens, so the caller can defer
      // the first resize by a frame, after the opening paint has measured the cell.
      const ensureOpened = (): boolean => {
        if (opened || !container.isConnected || !container.clientWidth || !container.clientHeight)
          return false
        opened = true
        term.open(container)
        claimFocus()
        // Expose the terminal font to CSS so the IME composition overlay (a separate
        // DOM element outside the canvas) matches the grid, otherwise Korean
        // shows a fallback font while composing and only snaps to D2Coding on commit.
        container.style.setProperty('--term-font', cfg.terminalFontFamily)
        container.style.setProperty('--term-font-size', `${cfg.terminalFontSize}px`)
        // The cell was just measured with whatever face is loaded right now. Ask
        // for the configured stack explicitly — a canvas measure doesn't wait for
        // a web font — and re-measure once it (or anything else) has arrived.
        document.fonts
          ?.load(`${term.options.fontSize}px ${term.options.fontFamily}`)
          .then(() => remeasureFont(true))
          .catch(() => {})
        return true
      }

      // ⌘F opens the in-terminal find box (don't forward the key to the shell).
      term.attachCustomKeyEventHandler((e) => {
        if (e.type === 'keydown' && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
          setSearchOpen(true)
          return false
        }
        return true
      })

      let ptyId: string | null = null
      let torn = false
      const disposers: Array<() => void> = []

      // Terminal habits people bring from other terminals, both off by default
      // because both surprise anyone who does NOT have the habit: a selection
      // that silently replaces the clipboard, and a right-click that pastes
      // instead of offering a menu.
      if (cfg.terminalCopyOnSelect) {
        const sub = term.onSelectionChange(() => {
          const text = term.getSelection()
          if (text) void navigator.clipboard.writeText(text).catch(() => {})
        })
        disposers.push(() => sub.dispose())
      }
      if (cfg.terminalRightClickPaste) {
        const paste = (e: MouseEvent): void => {
          e.preventDefault()
          void navigator.clipboard
            .readText()
            .then((text) => {
              if (text && ptyId) onWrite(ptyId, text)
            })
            .catch(() => {})
        }
        container.addEventListener('contextmenu', paste)
        disposers.push(() => container.removeEventListener('contextmenu', paste))
      }

      // Only a real geometry change reaches the PTY (main drops same-size resizes
      // too). A refit after a font load, a tab switch or a reveal must not make
      // every TUI redraw itself.
      let lastPtyCols = 0
      let lastPtyRows = 0
      const syncPtySize = (): void => {
        if (!ptyId) return
        if (term.cols === lastPtyCols && term.rows === lastPtyRows) return
        lastPtyCols = term.cols
        lastPtyRows = term.rows
        window.api.pty.resize(ptyId, term.cols, term.rows)
      }

      // --- the data path --------------------------------------------------------
      // main owns the model. Live chunks arrive as {data, rev, epoch}; a snapshot
      // as {data (libghostty snapshot bytes), rev, epoch}. `synced` means this
      // terminal reflects the model up to
      // some revision: a fresh spawn is synced from byte zero, a remount/reveal
      // is synced by the first snapshot. Until then live chunks wait, and once the
      // snapshot lands any chunk at or below its revision is already inside it
      // and is dropped — that is the whole race, closed by one comparison.
      let synced = false
      let generation = 0
      let epoch = 0
      let processedTotal = 0
      const pendingLive: Array<{ data: string; rev: number }> = []

      const queue: string[] = []
      let queuedChars = 0
      let drainScheduled = false
      const drainChannel = new MessageChannel()
      const scheduleDrain = (): void => {
        if (drainScheduled) return
        drainScheduled = true
        drainChannel.port2.postMessage(0)
      }
      const drain = (): void => {
        drainScheduled = false
        const started = performance.now()
        const gen = generation
        const ep = epoch
        let writes = 0
        while (queue.length && writes < MAX_WRITES_PER_DRAIN) {
          const chunk = queue.shift() as string
          queuedChars -= chunk.length
          writes++
          try {
            term.write(chunk, () => {
              // The ack is what lets main send more: it says "parsed", not
              // "received". A snapshot since then means a new epoch; its acks
              // would be counted against the wrong bytes, so stay silent.
              if (gen !== generation || ep !== epoch || !ptyId) return
              processedTotal += chunk.length
              window.api.pty.ack(ptyId, ep, processedTotal)
            })
          } catch {
            // Not renderable right now. Main will restore from the model on the
            // next reveal; count it as parsed so flow control can't deadlock.
            if (ptyId) {
              processedTotal += chunk.length
              window.api.pty.ack(ptyId, ep, processedTotal)
            }
          }
          if (performance.now() - started >= DRAIN_BUDGET_MS) break
        }
        if (queue.length) scheduleDrain()
      }
      drainChannel.port1.onmessage = drain
      const enqueue = (data: string): void => {
        queue.push(data)
        queuedChars += data.length
        // A flood the drain can't keep up with would otherwise grow renderer
        // memory without limit. Drop the oldest backlog; main's model still has
        // it and a reveal repaints from there.
        while (queuedChars > BACKLOG_CAP_CHARS && queue.length > 1) {
          const dropped = queue.shift() as string
          queuedChars -= dropped.length
        }
        scheduleDrain()
      }

      const isRenderable = (): boolean =>
        opened && container.isConnected && container.clientWidth > 0 && container.clientHeight > 0

      // Tell main whether this terminal wants bytes. Going hidden discards what is
      // queued: main restores from the model on reveal, so nothing is lost and
      // a hidden pane never stalls its shell.
      let reportedVisible = false
      const reportVisible = (): void => {
        if (!ptyId) return
        const v = isRenderable()
        if (v === reportedVisible) return
        reportedVisible = v
        if (!v) {
          queue.length = 0
          queuedChars = 0
          pendingLive.length = 0
          synced = false
        }
        window.api.pty.visible(ptyId, v)
      }

      const applySnapshot = (snap: { data: Uint8Array; rev: number; epoch: number }): void => {
        generation++
        epoch = snap.epoch
        processedTotal = 0
        queue.length = 0
        queuedChars = 0
        try {
          // The snapshot IS the model's terminal (both screens, scrollback,
          // modes), decoded in place. An empty or undecodable one starts clean.
          if (!term.restore(snap.data)) term.reset()
        } catch {
          /* not measured yet — the next reveal asks again */
        }
        synced = true
        // Live chunks that arrived while the snapshot was in flight: everything
        // at or below its revision is inside it already.
        for (const c of pendingLive) if (c.rev > snap.rev) enqueue(c.data)
        pendingLive.length = 0
      }

      const safeFit = (): void => {
        const rect = container.getBoundingClientRect()
        if (rect.width < 48 || rect.height < 24) {
          reportVisible()
          return
        }
        // Now sized, so open if we deferred it. On the opening frame, let it paint
        // once (so the cell is measured) before resizing. The rAF/timers/
        // ResizeObserver below re-run this to finish the fit.
        if (ensureOpened()) {
          requestAnimationFrame(safeFit)
          return
        }
        if (!opened) return
        let dims: { cols: number; rows: number } | undefined
        try {
          dims = term.proposeDimensions()
        } catch {
          return
        }
        if (!dims || !Number.isFinite(dims.cols) || !Number.isFinite(dims.rows)) return
        const cols = Math.max(8, dims.cols)
        const rows = Math.max(4, dims.rows)
        if (cols !== term.cols || rows !== term.rows) {
          try {
            term.resize(cols, rows)
          } catch {
            return
          }
        }
        syncPtySize()
        reportVisible()
      }

      // The cell is measured when the terminal opens and otherwise almost never again.
      // The bundled faces (JetBrains Mono Web, D2Coding Web) are font-display:
      // swap, so a terminal that opens before they load is sized for the
      // fallback: at 12px D2Coding measures 6px a cell where JetBrains Mono
      // draws 7.2px, and every glyph overruns its cell — garbled text that a
      // panel resize "fixes" only by repainting. Reassigning fontFamily did not
      // re-measure when tested, so call the measure directly (internal, hence
      // guarded), then rebuild the glyph atlas and refit to the real cell size.
      //
      // A face that loads without changing the cell (the bold weight, fetched the
      // first time bold text shows up) still leaves glyphs in the atlas that were
      // drawn with the fallback, so a font load always rebuilds the atlas.
      const remeasureFont = (fontLoaded = false): void => {
        if (torn || !opened) return
        const cs = (
          term as unknown as {
            _core?: { _charSizeService?: { width: number; height: number; measure?: () => void } }
          }
        )._core?._charSizeService
        let changed = false
        if (cs?.measure) {
          const { width, height } = cs
          try {
            cs.measure()
            changed = cs.width !== width || cs.height !== height
          } catch {
            /* keep the old cell; still repaint below */
          }
        }
        if (!changed && !fontLoaded) return
        try {
          term.clearTextureAtlas()
          term.refresh(0, term.rows - 1)
        } catch {
          /* repainted by the next fit */
        }
        if (changed) safeFit()
      }
      const onFontsLoaded = (): void => remeasureFont(true)
      document.fonts?.addEventListener('loadingdone', onFontsLoaded)
      disposers.push(() => document.fonts?.removeEventListener('loadingdone', onFontsLoaded))

      // Waking the machine can drop the canvas backing store. Repaint so an idle
      // full-screen TUI comes back without a keystroke.
      disposers.push(
        window.api.onSystemResumed(() => {
          if (torn) return
          try {
            term.refresh(0, term.rows - 1)
          } catch {
            /* term may be mid-dispose */
          }
        })
      )

      safeFit()

      // Keys typed before main has spawned the PTY are held, not dropped: a
      // command typed the moment the pane appears should still run.
      const earlyInput: string[] = []
      term.onData((data) => {
        if (ptyId) onWrite(ptyId, data)
        else earlyInput.push(data)
      })

      ;(async () => {
        const { id, existed, error } = await window.api.pty.open({
          sessionKey,
          cwd,
          initialCommand,
          cols: term.cols,
          rows: term.rows,
          configDir
        })
        if (torn) return
        if (error) {
          try {
            term.write(`\r\n\x1b[31m${error}\x1b[0m\r\n`)
          } catch {
            /* not measured yet */
          }
        }
        ptyId = id
        // A brand-new terminal has nothing to restore: it is ready as soon as
        // main has spawned it.
        if (!existed) setRestoring(false)
        // A fresh PTY has produced nothing yet, so this terminal IS in sync with the
        // model. A reattach waits for main's snapshot.
        synced = !existed
        onReadyRef.current?.(id)
        disposers.push(
          window.api.pty.onData(id, (chunk) => {
            if (chunk.epoch !== epoch && synced) return
            if (!reportedVisible) return
            if (!synced) {
              pendingLive.push({ data: chunk.data, rev: chunk.rev })
              return
            }
            enqueue(chunk.data)
          })
        )
        disposers.push(
          window.api.pty.onSnapshot(id, (snap) => {
            setRestoring(false)
            applySnapshot(snap)
          })
        )
        disposers.push(
          window.api.pty.onExit(id, () => term.write('\r\n\x1b[90m[process exited]\x1b[0m\r\n'))
        )
        for (const data of earlyInput.splice(0)) onWrite(id, data)
        safeFit()
        if (existed) setTimeout(safeFit, 60)
      })()

      // Only the settings a terminal draws with. Any other change (a slider in
      // Settings dragged across, a toggle elsewhere) used to repaint every
      // terminal for nothing.
      const termKey = (s: ReturnType<typeof getSettings>): string =>
        JSON.stringify([
          s.terminalFontFamily,
          s.terminalFontSize,
          s.terminalCursorStyle,
          s.terminalCursorBlink,
          s.terminalScrollback,
          s.theme,
          s.uiScale
        ])
      let lastTermKey = termKey(getSettings())
      disposers.push(
        useSettings.subscribe(() => {
          const s = getSettings()
          const k = termKey(s)
          if (k === lastTermKey) return
          lastTermKey = k
          term.options.fontFamily = s.terminalFontFamily
          term.options.fontSize = s.terminalFontSize
          // Everything that can change in place, changed in place: a setting
          // that only applies to terminals opened afterwards reads as one that
          // does not work.
          term.options.cursorStyle = s.terminalCursorStyle
          term.options.cursorBlink = s.terminalCursorBlink
          term.options.scrollback = Math.max(200, s.terminalScrollback)
          container.style.setProperty('--term-font', s.terminalFontFamily)
          container.style.setProperty('--term-font-size', `${s.terminalFontSize}px`)
          requestAnimationFrame(() => {
            term.options.theme = terminalTheme()
          })
          remeasureFont()
          safeFit()
        })
      )

      const raf = requestAnimationFrame(safeFit)
      const t1 = setTimeout(safeFit, 60)
      const t2 = setTimeout(safeFit, 300)
      let fitDebounce: ReturnType<typeof setTimeout> | null = null
      const ro = new ResizeObserver(() => {
        if (fitDebounce) clearTimeout(fitDebounce)
        fitDebounce = setTimeout(safeFit, 110)
      })
      ro.observe(container)

      const onFocusIn = (): void => {
        if (paneId != null) setFocusRegion({ kind: 'terminal', paneId })
        onFocusRef.current?.()
      }
      container.addEventListener('focusin', onFocusIn)
      disposers.push(registerPaneFocuser(sessionKey, () => opened && term.focus()))
      if (paneId != null) disposers.push(registerPaneClearer(paneId, () => term.clear()))

      return () => {
        torn = true
        cancelAnimationFrame(raf)
        cancelAnimationFrame(focusRaf)
        clearTimeout(t1)
        clearTimeout(t2)
        if (fitDebounce) clearTimeout(fitDebounce)
        ro.disconnect()
        container.removeEventListener('focusin', onFocusIn)
        // Main keeps the model; just say we're gone so it stops delivering.
        if (ptyId && reportedVisible) window.api.pty.visible(ptyId, false)
        // Stop the cooperative drain and release its ports with the pane.
        queue.length = 0
        queuedChars = 0
        drainChannel.port1.onmessage = null
        drainChannel.port1.close()
        drainChannel.port2.close()
        disposers.forEach((d) => d())
        searchRef.current = null
        refocusRef.current = null
        setTermBgRef.current = null
        if (liveTerm === term) liveTerm = null
        if (import.meta.env.DEV) {
          const w = window as unknown as { __rivenTerms?: Record<string, GhosttyTerm> }
          if (w.__rivenTerms?.[sessionKey] === term) delete w.__rivenTerms[sessionKey]
        }
        term.dispose()
      }
    }

    // --- visibility + idle → mount / release the renderer ----------------------
    let visible = false
    let agent = false
    let busy = false
    let hideTimer: ReturnType<typeof setTimeout> | null = null

    // The engine needs its wasm before the first mount (cached per window, so
    // only the first pane waits). Until it has loaded nothing mounts; if it
    // can't load at all, say so in the pane instead of staying blank.
    let unmounted = false
    loadGhostty().then(
      (g) => {
        ghostty = g
        if (!unmounted) reconcile()
      },
      (e) => {
        console.error('[terminal] ghostty engine failed to load', e)
        if (unmounted) return
        const msg = document.createElement('div')
        msg.className = 'terminal-engine-error'
        msg.textContent = t('term.engineFailed', { err: e instanceof Error ? e.message : String(e) })
        container.appendChild(msg)
      }
    )

    const reconcile = (): void => {
      const vt = ghostty
      if (!vt) return
      // A hidden-but-retained pane (agent still working) must not keep blinking its
      // cursor: the blink timer repaints the cursor row ~2x/sec forever, which is
      // renderer CPU nobody can see. Park it while hidden, restore on show.
      if (liveTerm) {
        const wantBlink = visible
        if (liveTerm.options.cursorBlink !== wantBlink) liveTerm.options.cursorBlink = wantBlink
      }
      // Keep the renderer alive while visible OR while an agent is working (its
      // output stays in main's model either way; keeping the renderer avoids a full
      // snapshot repaint on every quick tab flip). Release it only when hidden
      // AND idle, after a short grace period.
      const shouldMount = visible || agent || busy
      if (shouldMount) {
        if (hideTimer) {
          clearTimeout(hideTimer)
          hideTimer = null
        }
        if (!teardown) teardown = mountTerminal(vt)
      } else {
        if (hideTimer || !teardown) return
        hideTimer = setTimeout(() => {
          hideTimer = null
          if (!visible && !agent && !busy && teardown) {
            teardown()
            teardown = null
          }
        }, VIRTUALIZE_DELAY_MS)
      }
    }

    const io = new IntersectionObserver((entries) => {
      const e = entries[entries.length - 1]
      const nowVisible = e.isIntersecting && e.intersectionRatio > 0
      visible = nowVisible
      reconcile()
    })
    io.observe(container)
    // IntersectionObserver fires async; if we're already laid out and visible,
    // mount promptly so the PTY spawns without waiting for the first callback.
    if (container.getBoundingClientRect().width > 0) {
      visible = true
      reconcile()
    }

    const offStatus = window.api.pty.onStatus(({ key, busy: b }) => {
      if (key !== sessionKey) return
      busy = b
      reconcile()
    })
    const offAgent = window.api.pty.onAgent(({ key, agent: a }) => {
      if (key !== sessionKey) return
      agent = a
      reconcile()
    })

    return () => {
      unmounted = true
      io.disconnect()
      offStatus()
      offAgent()
      if (hideTimer) clearTimeout(hideTimer)
      teardown?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const findNext = (back: boolean): void => {
    if (!query) return
    if (back) searchRef.current?.findPrevious(query)
    else searchRef.current?.findNext(query)
  }
  const closeSearch = (): void => {
    setSearchOpen(false)
    searchRef.current?.clearDecorations()
    refocusRef.current?.()
  }

  return (
    <div className="terminal-pane-outer">
      <div className="terminal-pane" ref={containerRef} />
      {/* Restoring a terminal takes a moment — main has to hand back the model of
          a session that may hold thousands of lines — and until it does the pane
          is a blank black rectangle, which reads as a broken pane rather than a
          loading one. */}
      {restoring && (
        <div className="pane-loading over" role="status">
          <div className="pane-skel term">
            <span className="pane-skel-line" />
            <span className="pane-skel-line short" />
            <span className="pane-skel-line" />
            <span className="pane-skel-line tiny" />
          </div>
          <div className="pane-loading-label">
            <Loader2 size={12} className="spin" />
            {t('term.restoring')}
          </div>
        </div>
      )}
      {searchOpen && (
        <div className="term-search">
          <input
            className="term-search-input"
            autoFocus
            value={query}
            placeholder="찾기"
            onChange={(e) => {
              setQuery(e.target.value)
              searchRef.current?.findNext(e.target.value)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                findNext(e.shiftKey)
              } else if (e.key === 'Escape') {
                e.preventDefault()
                closeSearch()
              }
            }}
          />
          <button className="term-search-btn" title="이전" onClick={() => findNext(true)}>
            <ChevronUp size={13} />
          </button>
          <button className="term-search-btn" title="다음" onClick={() => findNext(false)}>
            <ChevronDown size={13} />
          </button>
          <button className="term-search-btn" title="닫기" onClick={closeSearch}>
            <X size={13} />
          </button>
        </div>
      )}
    </div>
  )
}
