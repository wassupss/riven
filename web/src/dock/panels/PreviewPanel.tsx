import { useSession } from '../../state/session'
import { isWindowHiddenByMain } from '../../lib/windowVisibility'
import '../../styles/browser-bookmarks.css'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { DockviewPanelApi } from 'dockview-core'
import { pathOf } from '../../state/session'
import { contextBus } from '../../bridge/contextBus'
import { placeable } from '../../lib/viewRect'
import { attachToWorkspaceAgent } from '../../state/agents'
import { useT } from '../../i18n'
import { useBrowser, activeTab, activeTabId } from '../../state/browser'
import { getSettings } from '../../state/settings'
import { registerTabCloser } from '../../keybindings/focus'
import { intersects, overlayRects, watchDomOverlays } from '../../lib/domOverlays'
import {
  ArrowLeft,
  ArrowRight,
  RotateCw,
  X,
  Plus,
  Star,
  Globe,
  MoreVertical,
  History as HistoryIcon,
  Trash2
} from 'lucide-react'

interface Bookmark {
  url: string
  title: string
}
interface HistoryItem {
  url: string
  title: string
  ts: number
}

// Build a favicon URL from a page URL's host (guarding invalid urls). Google's
// s2 endpoint returns a rasterized icon for the domain; the app CSP allows it.
export function faviconUrl(url: string): string {
  try {
    const host = new URL(url).host
    if (!host) return ''
    return `https://www.google.com/s2/favicons?domain=${host}&sz=64`
  } catch {
    return ''
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).host || url
  } catch {
    return url
  }
}

// Favicon image with a graceful fallback to the lucide Globe icon (on load
// error or when the url has no derivable host).
function Favicon({ url, size = 16 }: { url: string; size?: number }): JSX.Element {
  const [err, setErr] = useState(false)
  const src = faviconUrl(url)
  if (err || !src) return <Globe size={size} className="bm-fav" />
  return (
    <img
      className="bm-fav"
      src={src}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      onError={() => setErr(true)}
    />
  )
}

// Turn an address-bar entry into a URL: keep full URLs, prepend a scheme for
// hosts (localhost:3000, example.com), and treat plain words as a web search.
export function normalizeUrl(input: string): string {
  const s = input.trim()
  if (!s) return ''
  if (/^https?:\/\//i.test(s) || /^(file|about|data):/i.test(s)) return s
  const looksLikeHost = /^localhost([:/]|$)/i.test(s) || /^[\w-]+(\.[\w-]+)+([:/]|$)/.test(s)
  if (looksLikeHost) return 'http://' + s
  const tmpl = getSettings().browserSearch || 'https://www.google.com/search?q={q}'
  return tmpl.replace('{q}', encodeURIComponent(s))
}

// Browser panels currently in front (see the browser-active effect below).
const activeBrowsers = new Set<string>()

// A pop-out window's name for main: put on the window object itself, which main
// can read back from that window's own page (the pop-out is same-origin).
function popoutKey(w: Window): string {
  const tagged = w as Window & { __rivenPopout?: string }
  if (!tagged.__rivenPopout) tagged.__rivenPopout = `popout-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`
  return tagged.__rivenPopout
}

// ⌘W closes the current browser tab. The last one is left to close the panel:
// the panel reopens a blank tab whenever it has none, so closing it would only
// swap it for an empty one.
registerTabCloser('preview', (wid) => {
  const cur = wid ? useBrowser.getState().byWs[wid] : undefined
  if (!wid || !cur?.activeId || cur.tabs.length <= 1) return false
  useBrowser.getState().closeTab(wid, cur.activeId)
  return true
})

export default function PreviewPanel({
  workspace,
  contextWorkspace = workspace,
  api
}: {
  workspace: string
  contextWorkspace?: string | null
  api?: DockviewPanelApi
}): JSX.Element {
  const t = useT()
  const ws = useBrowser((s) => s.byWs[workspace])
  const ensureWs = useBrowser((s) => s.ensureWs)
  const newTab = useBrowser((s) => s.newTab)
  const closeTab = useBrowser((s) => s.closeTab)
  const selectTab = useBrowser((s) => s.selectTab)
  const navigateTab = useBrowser((s) => s.navigate)
  const goTab = useBrowser((s) => s.go)

  const tabs = ws?.tabs ?? []
  const ownIds = tabs.map((tb) => tb.id).join(',')
  // Kept in a ref as well, so the unmount hide below knows which views were ours
  // without re-running (and without hiding another workspace's page).
  const ownRef = useRef(ownIds)
  ownRef.current = ownIds
  const activeId = ws?.activeId ?? null
  const active = tabs.find((tb) => tb.id === activeId) ?? null
  const isStart = !active || !active.view // blank new-tab page

  const [addr, setAddr] = useState('')
  const [editing, setEditing] = useState(false)
  const [finding, setFinding] = useState(false)
  const [findText, setFindText] = useState('')
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([])
  const [history, setHistory] = useState<HistoryItem[]>([])
  const [suggestOpen, setSuggestOpen] = useState(false)
  const viewportRef = useRef<HTMLDivElement>(null)
  const lastSent = useRef('')
  // The omnibox dropdown is drawn by a NATIVE overlay view (renderer DOM can't
  // paint above a WebContentsView), positioned right under the address bar.
  const addrWrapRef = useRef<HTMLDivElement | null>(null)
  const [suggestIndex, setSuggestIndex] = useState(0)

  // Keep native context menus in the current UI language.
  useEffect(() => {
    window.api.browser.setLang(getSettings().language === 'en' ? 'en' : 'ko')
  }, [])

  useEffect(() => {
    ensureWs(workspace)
    if ((useBrowser.getState().byWs[workspace]?.tabs.length ?? 0) === 0) newTab(workspace)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace])

  useEffect(() => {
    if (!editing) setAddr(active?.url ?? '')
  }, [active?.url, editing])

  const loadStore = useCallback(async () => {
    const [b, h] = await Promise.all([window.api.browser.bookmarks(), window.api.browser.history()])
    setBookmarks(b)
    setHistory(h)
  }, [])

  useEffect(() => {
    void loadStore()
    return window.api.browser.onEvent((e) => {
      if (e.kind === 'store') void loadStore()
      // Right-click menu actions routed back from the page's native context menu.
      else if (e.kind === 'agent-action') {
        if (e.action === 'capture') void captureToClaude()
        else if (e.action === 'pick') void pickElementToChat()
        else if (e.action === 'find') setFinding(true)
        else if (e.action === 'selection' && e.text)
          sendToChat(`${t('preview.selectionNote')} (${active?.url ?? ''})\n"""${String(e.text)}"""`)
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadStore, workspace, activeId, active?.url])

  const syncBounds = useCallback(() => {
    const el = viewportRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    // The window this panel is drawn in. Popped out, that is not `window`: the
    // pop-out is a separate window that this same code renders into, so its
    // measurements are against ITS viewport, and main has to be told which
    // window to put the page in.
    const hostWin = el.ownerDocument.defaultView ?? window
    const host = hostWin === window ? null : popoutKey(hostWin)
    // Also require the dock panel itself to be the visible tab of its group — the
    // WebContentsView is a native overlay that keeps painting on top when this
    // panel becomes an inactive tab (e.g. a terminal opened beside it), so we must
    // explicitly hide it then instead of relying on the viewport rect alone.
    const panelVisible = api ? api.isVisible : true
    // Is this panel actually on screen? A workspace that is not the current one
    // is display:none, so its panels keep polling while measuring 0×0 — and the
    // old code READ THAT AS "don't touch anything" and returned, leaving the
    // native page view painted over the workspace you had just switched to.
    const onScreen = !!el.offsetParent
    // A box that isn't inside the window is a stale measurement, not a panel —
    // obeying it is what threw the page view into a corner (see placeable).
    const sane = placeable(r, { width: hostWin.innerWidth, height: hostWin.innerHeight })
    // Only a panel that IS on screen gets the benefit of the doubt on a bad
    // measurement (a transient 0×0 during layout must not make the page blink).
    const hidden = hostWin === window && isWindowHiddenByMain()
    if (onScreen && panelVisible && !sane && !hidden) return
    // A menu or dialog over the panel is painted under the native page, so the page steps
    // aside while one overlaps it (the same as a settings overlay, but per panel).
    const covered = hostWin === window && overlayRects(el).some((o) => intersects(o, r))
    const visible = onScreen && panelVisible && sane && !hidden && !covered
    const id = activeTabId(workspace)
    const tab = activeTab(workspace)
    // Hide all views on the blank start page (no view for this tab).
    const payload =
      visible && id && tab?.view
        ? { activeId: id, rect: { x: r.left, y: r.top, width: r.width, height: r.height }, host }
        : { activeId: null, rect: null, host }
    const key = JSON.stringify(payload)
    if (key === lastSent.current) return
    lastSent.current = key
    window.api.browser.sync(
      payload.activeId,
      payload.rect,
      { w: hostWin.innerWidth, h: hostWin.innerHeight },
      // Ours to hide, and nobody else's.
      ownIds.split(',').filter(Boolean),
      host
    )
    // A stable string, not the array: `tabs` is rebuilt on every render, and
    // depending on it would rebuild this callback (and its 250ms interval) just
    // as often.
  }, [workspace, api, ownIds])

  // Re-sync the moment this panel is shown/hidden or made the active tab, so the
  // native view appears/disappears immediately (not on the next 250ms poll).
  useEffect(() => {
    if (!api) return
    const onChange = (): void => {
      lastSent.current = ''
      syncBounds()
    }
    const subs = [api.onDidVisibilityChange(onChange), api.onDidActiveChange(onChange)]
    return () => subs.forEach((s) => s.dispose())
  }, [api, syncBounds])

  // An overlay opening or closing over this panel: step the page aside or back.
  useEffect(
    () =>
      watchDomOverlays(() => {
        lastSent.current = ''
        syncBounds()
      }),
    [syncBounds]
  )

  useEffect(() => {
    syncBounds()
    const ro = new ResizeObserver(syncBounds)
    if (viewportRef.current) ro.observe(viewportRef.current)
    // The poll stays: ResizeObserver reports a SIZE change, not a move, and a
    // neighbour being dragged moves this panel without resizing it — the page
    // view would stay where it was. But it only needs to be quick while the
    // panel is on screen. Off screen (another tab, another workspace, the
    // window minimised) it slows right down: every browser panel in every
    // retained workspace used to force a layout four times a second, forever.
    // Coming back on screen does not wait for it — the visibility, focus and
    // workspace-switch triggers below re-sync at once.
    let timer: ReturnType<typeof setTimeout> | null = null
    const tick = (): void => {
      syncBounds()
      const viewport = viewportRef.current
      const shown = !!viewport?.offsetParent && (viewport.ownerDocument !== document || !isWindowHiddenByMain())
      timer = setTimeout(tick, shown ? 250 : 2000)
    }
    timer = setTimeout(tick, 250)
    const offWs = useSession.subscribe((st, prev) => {
      if (st.activeWorkspace !== prev.activeWorkspace) {
        lastSent.current = ''
        requestAnimationFrame(syncBounds)
      }
    })
    window.addEventListener('resize', syncBounds)
    // Coming back from another app: the dock re-lays out, and the rect measured
    // while riven was in the background was not trustworthy.
    const refresh = (): void => {
      lastSent.current = ''
      requestAnimationFrame(syncBounds)
    }
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      ro.disconnect()
      if (timer) clearTimeout(timer)
      offWs()
      window.removeEventListener('resize', syncBounds)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [syncBounds, tabs.length, activeId, isStart])

  useEffect(
    () => () => window.api.browser.sync(null, null, undefined, ownRef.current.split(',').filter(Boolean)),
    []
  )

  // Main asks after it moved a page view back from a closed pop-out: the last
  // position this panel sent may have been applied and then undone.
  useEffect(
    () =>
      window.api.browser.onEvent((e) => {
        if (e.kind !== 'resync') return
        lastSent.current = ''
        requestAnimationFrame(syncBounds)
      }),
    [syncBounds]
  )

  // While this browser panel is the one in front, the app's decorative motion
  // (rings, shimmers, pulses) pauses — see body.browser-active in styles.css.
  // The page is drawn by the same GPU process as the rest of riven, and every
  // animation running elsewhere in the window was frames taken from scrolling
  // it. Several panels (one per workspace) can exist, so each one registers
  // itself and the class is on while any of them is active.
  useEffect(() => {
    if (!api) return
    const id = api.id + '@' + workspace
    const update = (): void => {
      if (api.isActive && api.isVisible) activeBrowsers.add(id)
      else activeBrowsers.delete(id)
      document.body.classList.toggle('browser-active', activeBrowsers.size > 0)
    }
    update()
    const subs = [api.onDidActiveChange(update), api.onDidVisibilityChange(update)]
    return () => {
      subs.forEach((d) => d.dispose())
      activeBrowsers.delete(id)
      document.body.classList.toggle('browser-active', activeBrowsers.size > 0)
    }
  }, [api, workspace])

  const navigate = (raw: string): void => {
    const url = normalizeUrl(raw)
    if (!url) return
    setSuggestOpen(false)
    if (activeId) navigateTab(workspace, url)
    else newTab(workspace, url)
  }

  const isBookmarked = !!active && bookmarks.some((b) => b.url === active.url)
  const toggleBookmark = async (): Promise<void> => {
    if (!active?.url) return
    if (isBookmarked) await window.api.browser.removeBookmark(active.url)
    else await window.api.browser.addBookmark({ url: active.url, title: active.title || active.url })
  }

  // Deliver browser context to the workspace's agent: prefer a native chat pane
  // (append to its composer), else fall back to a terminal agent via contextBus.
  const sendToChat = (text: string): void => {
    if (contextWorkspace && !attachToWorkspaceAgent(contextWorkspace, text)) contextBus.sendText(contextWorkspace, text)
  }

  const captureToClaude = async (): Promise<void> => {
    if (!activeId) return
    const dataUrl = await window.api.browser.capture(activeId)
    if (!dataUrl) return
    if (!contextWorkspace) return
    const saved = await window.api.bridge.saveCapture(pathOf(contextWorkspace), dataUrl)
    sendToChat(`${t('preview.captureNote')} (${active?.url ?? ''})\n${saved}`)
  }

  // Let the user click an element in the page; send its cropped screenshot +
  // selector + markup to the agent so it knows exactly which element is meant.
  const pickElementToChat = async (): Promise<void> => {
    if (!activeId) return
    const r = await window.api.browser.pickElement(activeId)
    if (!r) return
    let line = `${t('preview.pickNote')} \`${r.selector}\` (${active?.url ?? ''})`
    if (r.dataUrl) {
      if (!contextWorkspace) return
      const saved = await window.api.bridge.saveCapture(pathOf(contextWorkspace), r.dataUrl)
      line += `\n${saved}`
    }
    if (r.html) line += `\n\`\`\`html\n${r.html}\n\`\`\``
    sendToChat(line)
  }

  const runFind = (text: string): void => {
    if (activeId) window.api.browser.find(activeId, text)
  }

  // Address-bar suggestions: bookmarks + history matching the typed text.
  const q = addr.trim().toLowerCase()
  const suggestions =
    editing && q
      ? [
          ...bookmarks.filter((b) => b.url.toLowerCase().includes(q) || b.title.toLowerCase().includes(q)),
          ...history.filter((h) => h.url.toLowerCase().includes(q) || h.title.toLowerCase().includes(q))
        ].slice(0, 8)
      : []

  // A WebContentsView is a native layer that ALWAYS paints above renderer DOM, so
  // the dropdown would be drawn underneath the page, because a native view always
  // paints above renderer DOM. It lives in its own window instead (main opens a
  // non-focusable one, so it cannot take the keyboard the way a WebContentsView
  // overlay did), and the page underneath is left exactly where it is.
  const suggestVisible = suggestOpen && suggestions.length > 0
  const suggestKey = suggestions.map((x) => x.url).join('|')
  useEffect(() => {
    const el = addrWrapRef.current
    if (!suggestVisible || !el) {
      window.api.browser.suggest(null, [], 0)
      return
    }
    const r = el.getBoundingClientRect()
    if (!placeable(r, { width: window.innerWidth, height: window.innerHeight }, 0)) {
      window.api.browser.suggest(null, [], 0)
      return
    }
    const rowH = 30
    window.api.browser.suggest(
      { x: r.left, y: r.bottom + 3, width: r.width, height: Math.min(suggestions.length, 8) * rowH + 8 },
      suggestions.map((x) => ({ url: x.url, title: x.title })),
      suggestIndex
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggestVisible, suggestKey, suggestIndex])

  // Clicking a row in that window navigates here.
  useEffect(() => {
    return window.api.browser.onSuggestPick((i) => {
      const s = suggestions[i]
      if (s) navigate(s.url)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggestKey])

  // Never leave the suggestion window behind when this panel goes away.
  useEffect(() => () => window.api.browser.suggest(null, [], 0), [])

  return (
    <div
      className="browser-panel"
      // Clicking riven's own chrome (tabs, toolbar, the address bar) takes the
      // keyboard back from the page: a WebContentsView keeps focus once it has
      // it, so the address bar showed a caret and swallowed every keystroke —
      // the URL could never be changed after the first load. The page keeps
      // focus for clicks inside itself, which never reach this handler.
      onMouseDownCapture={() => window.api.browser.focusApp()}
    >
      <div className="browser-tabs">
        {tabs.map((tb) => (
          <div
            key={tb.id}
            className={`browser-tab${tb.id === activeId ? ' active' : ''}`}
            onClick={() => selectTab(workspace, tb.id)}
            title={tb.url || t('browser.newTab')}
          >
            {tb.favicon ? (
              <img className="browser-tab-fav" src={tb.favicon} alt="" />
            ) : (
              <Globe size={12} className="browser-tab-fav" />
            )}
            <span className="browser-tab-title">
              {tb.loading ? '…' : tb.title || tb.url || t('browser.newTabTitle')}
            </span>
            <button
              className="browser-tab-close"
              onClick={(e) => {
                e.stopPropagation()
                closeTab(workspace, tb.id)
              }}
            >
              <X size={11} />
            </button>
          </div>
        ))}
        <button className="browser-tab-new" title={t('browser.newTab')} onClick={() => newTab(workspace)}>
          <Plus size={13} />
        </button>
      </div>

      <div className="browser-bar">
        <button className="browser-nav" disabled={!active?.canBack} onClick={() => goTab(workspace, 'back')}>
          <ArrowLeft size={14} />
        </button>
        <button className="browser-nav" disabled={!active?.canForward} onClick={() => goTab(workspace, 'forward')}>
          <ArrowRight size={14} />
        </button>
        <button
          className="browser-nav"
          onClick={() => goTab(workspace, active?.loading ? 'stop' : 'reload')}
          title={active?.loading ? t('browser.stop') : t('browser.reload')}
        >
          {active?.loading ? <X size={14} /> : <RotateCw size={13} />}
        </button>
        <div className="browser-addr-wrap" ref={addrWrapRef}>
          <input
            className="url-input browser-addr"
            value={addr}
            placeholder={t('browser.addrPlaceholder')}
            onFocus={() => {
              window.api.browser.focusApp()
              setEditing(true)
              setSuggestOpen(true)
            }}
            onBlur={() => {
              setEditing(false)
              setTimeout(() => setSuggestOpen(false), 120)
            }}
            onChange={(e) => {
              setAddr(e.target.value)
              setSuggestOpen(true)
              setSuggestIndex(0)
            }}
            onKeyDown={(e) => {
              // Arrow keys move the highlight in the suggestion list;
              // Enter takes the highlighted row (or the typed text when none).
              if (suggestVisible && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                e.preventDefault()
                const n = suggestions.length
                setSuggestIndex((i) => (e.key === 'ArrowDown' ? (i + 1) % n : (i - 1 + n) % n))
                return
              }
              if (e.key === 'Enter') {
                const picked = suggestVisible ? suggestions[suggestIndex] : null
                navigate(picked ? picked.url : addr)
                ;(e.target as HTMLInputElement).blur()
              } else if (e.key === 'Escape') setSuggestOpen(false)
            }}
          />
          {active?.view && (
            <button
              className={`browser-star${isBookmarked ? ' on' : ''}`}
              title={t('browser.bookmark')}
              onClick={toggleBookmark}
            >
              <Star size={13} fill={isBookmarked ? 'currentColor' : 'none'} />
            </button>
          )}
        </div>
        {/* Everything except back/forward/reload lives in this overflow menu — a
            NATIVE popup (the web view paints on top, so an HTML dropdown can't
            show over it without blanking the page). */}
        <button
          className="browser-nav"
          title={t('browser.more')}
          disabled={!active?.view}
          onClick={() => activeId && window.api.browser.barMenu(activeId)}
        >
          <MoreVertical size={15} />
        </button>
      </div>

      {/* Bookmarks bar (Chrome-like): saved sites for one-click nav. Shown only
          when there are bookmarks; add/remove via the address-bar star. */}
      {bookmarks.length > 0 && (
        <div className="browser-bookmarks">
          {bookmarks.map((b) => (
            <button
              key={b.url}
              className="browser-bm"
              title={b.url}
              onClick={() => navigate(b.url)}
              onContextMenu={(e) => {
                e.preventDefault()
                void window.api.browser.removeBookmark(b.url)
              }}
            >
              <Favicon url={b.url} size={15} />
              <span className="browser-bm-title">{b.title || b.url}</span>
            </button>
          ))}
        </div>
      )}

      {finding && (
        <div className="browser-find">
          <input
            className="url-input"
            autoFocus
            value={findText}
            placeholder={t('browser.findPlaceholder')}
            onChange={(e) => {
              setFindText(e.target.value)
              runFind(e.target.value)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') runFind(findText)
              else if (e.key === 'Escape') {
                setFinding(false)
                runFind('')
              }
            }}
          />
          <button
            className="browser-nav"
            onClick={() => {
              setFinding(false)
              runFind('')
            }}
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Start page (blank tab): bookmarks + recent history. Real pages float over
          this box as a WebContentsView positioned by main. */}
      <div className="browser-viewport" ref={viewportRef}>
        {isStart && (
          <div className="browser-start">
            <div className="browser-start-inner">
              {bookmarks.length > 0 && (
                <div className="browser-start-section">
                  <div className="browser-start-label">
                    <Star size={12} /> {t('browser.bookmarks')}
                  </div>
                  <div className="browser-start-grid">
                    {bookmarks.map((b) => (
                      <button
                        key={b.url}
                        className="browser-start-card"
                        title={b.url}
                        onClick={() => navigate(b.url)}
                      >
                        <Favicon url={b.url} size={32} />
                        <span className="browser-start-card-title">{b.title || hostOf(b.url)}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {history.length > 0 && (
                <div className="browser-start-section">
                  <div className="browser-start-label">
                    <span className="browser-start-label-text">
                      <HistoryIcon size={12} /> {t('browser.recent')}
                    </span>
                    <button
                      className="browser-start-clear"
                      title={t('browser.clearHistory')}
                      onClick={() => void window.api.browser.clearHistory()}
                    >
                      <Trash2 size={12} /> {t('browser.clearHistory')}
                    </button>
                  </div>
                  <div className="browser-start-recent">
                    {history.slice(0, 8).map((h) => (
                      <button
                        key={h.url}
                        className="browser-start-recent-item"
                        title={h.url}
                        onClick={() => navigate(h.url)}
                      >
                        <Favicon url={h.url} size={16} />
                        <span className="browser-start-recent-text">
                          <span className="browser-start-recent-title">
                            {h.title || hostOf(h.url)}
                          </span>
                          <span className="browser-start-recent-host">{hostOf(h.url)}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {bookmarks.length === 0 && history.length === 0 && (
                <div className="browser-start-hint">{t('browser.startHint')}</div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
