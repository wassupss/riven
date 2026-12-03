// The pieces of riven's browser tools (state/mcpTools.ts) that do not need the
// app: what a typed address becomes, and the functions that run INSIDE the page
// for a click, a fill, the outline and the log recorder. They are sent to the page as their own source,
// so they must stand alone: no imports, no helpers from this file.

// A bare host ("localhost:3000", "example.com/x") gets http://. Anything that
// already names a scheme the browser can load is left alone.
export function browserUrl(url: string): string {
  const u = url.trim()
  return /^(https?|file|about|data|blob):/i.test(u) ? u : 'http://' + u
}

// The kind as riven_open_panel takes it. A chat pane's id is chat-<uuid> and a
// terminal's is term-<n>; the bare id was reported as the kind ("chat-8f5c…").
export function panelKind(id: string, component?: string): string {
  if (/^(chat|clichat)-/.test(id)) return 'chat'
  if (/^term-\d+$/.test(id)) return 'terminal'
  return component ?? id.replace(/-\d+$/, '')
}

// The page-side halves of click and fill, kept as real functions so they are
// type-checked and testable, and sent to the page as source.
//
// click: a bare el.click() raises only `click`. Menus, selects and buttons
// built on pointer events (most component libraries) listen for pointerdown /
// mousedown and never opened.
export function pageClick(sel: string): string {
  // "@e12": an element named by the last outline (pageOutline).
  const byRef = sel.charAt(0) === '@'
  const refs = (window as unknown as { __rivenRefs?: Record<string, HTMLElement> }).__rivenRefs
  const el = byRef ? (refs?.[sel.slice(1)] ?? null) : (document.querySelector(sel) as HTMLElement | null)
  if (byRef && !el?.isConnected) return '(stale ref: read the outline again)'
  if (!el) return '(no match)'
  el.scrollIntoView({ block: 'center', inline: 'center' })
  const r = el.getBoundingClientRect()
  const at = {
    bubbles: true,
    cancelable: true,
    composed: true,
    view: window,
    clientX: r.left + r.width / 2,
    clientY: r.top + r.height / 2,
    button: 0
  }
  // Object.assign, not spread: this function is sent to the page as source, so
  // it must not lean on a helper the bundler would put outside it.
  const ptr = (buttons: number): PointerEventInit =>
    Object.assign({ pointerId: 1, pointerType: 'mouse', isPrimary: true, buttons }, at)
  const P = window.PointerEvent
  if (P) el.dispatchEvent(new P('pointerdown', ptr(1)))
  el.dispatchEvent(new MouseEvent('mousedown', Object.assign({ buttons: 1 }, at)))
  if (typeof el.focus === 'function') el.focus({ preventScroll: true })
  if (P) el.dispatchEvent(new P('pointerup', ptr(0)))
  el.dispatchEvent(new MouseEvent('mouseup', at))
  el.click()
  return 'clicked'
}

// fill: assigning el.value on a React-controlled input is swallowed (React
// patches the instance's value setter and sees no change), so the prototype's
// own setter is used. Checkboxes/radios take true|false, a select takes an
// option's value or its label, and a contenteditable takes text.
export function pageFill(sel: string, val: string, submit: boolean): string {
  const byRef = sel.charAt(0) === '@'
  const refs = (window as unknown as { __rivenRefs?: Record<string, HTMLElement> }).__rivenRefs
  const el = byRef ? (refs?.[sel.slice(1)] ?? null) : (document.querySelector(sel) as HTMLElement | null)
  if (byRef && !el?.isConnected) return '(stale ref: read the outline again)'
  if (!el) return '(no match)'
  el.focus({ preventScroll: true })
  const fire = (): void => {
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  }
  const set = (proto: object, key: string, v: unknown): void => {
    const d = Object.getOwnPropertyDescriptor(proto, key)
    if (d?.set) d.set.call(el, v)
    else (el as unknown as Record<string, unknown>)[key] = v
  }
  if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
    const want = !/^(false|0|off|no|)$/i.test(val.trim())
    // A click is what a framework listens to; only click when it changes.
    if (el.checked !== want) el.click()
    if (el.checked !== want) return `error: the ${el.type} did not change`
  } else if (el instanceof HTMLInputElement) {
    if (el.type === 'file') return 'error: a file input cannot be filled'
    set(HTMLInputElement.prototype, 'value', val)
    fire()
  } else if (el instanceof HTMLTextAreaElement) {
    set(HTMLTextAreaElement.prototype, 'value', val)
    fire()
  } else if (el instanceof HTMLSelectElement) {
    const opts = Array.from(el.options)
    const opt =
      opts.find((o) => o.value === val) ?? opts.find((o) => o.text.trim() === val.trim())
    if (!opt) {
      const have = opts.map((o) => o.value).slice(0, 30).join(', ')
      return `error: no option "${val}" (options: ${have})`
    }
    set(HTMLSelectElement.prototype, 'value', opt.value)
    fire()
  } else if (el.isContentEditable) {
    el.textContent = val
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: val }))
  } else {
    return `error: <${el.tagName.toLowerCase()}> is not something that can be filled`
  }
  if (submit) {
    const form = (el as HTMLInputElement).form
    if (form) {
      if (form.requestSubmit) form.requestSubmit()
      else form.submit()
    } else {
      // No form: Enter is what such a field submits on.
      const k = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }
      el.dispatchEvent(new KeyboardEvent('keydown', k))
      el.dispatchEvent(new KeyboardEvent('keyup', k))
    }
  }
  return 'filled'
}

// scroll: a selector or an @ref into view, an absolute y, or the bottom.
export function pageScroll(sel: string, y: number | null): string {
  if (sel) {
    const byRef = sel.charAt(0) === '@'
    const refs = (window as unknown as { __rivenRefs?: Record<string, HTMLElement> }).__rivenRefs
    const el = byRef ? (refs?.[sel.slice(1)] ?? null) : document.querySelector(sel)
    if (byRef && !el?.isConnected) return '(stale ref: read the outline again)'
    if (!el) return '(no match)'
    el.scrollIntoView({ block: 'center' })
  } else if (y != null) window.scrollTo(0, y)
  else window.scrollTo(0, document.body.scrollHeight)
  return 'scrolled'
}

// outline: the page as an agent needs it to act. One line per thing a person
// could name: landmarks, headings, text, and every control with a ref
// ("@e7") that click/fill/scroll take in place of a selector. A selector an
// agent guesses from markup it has not seen is the usual way a click misses;
// a ref cannot miss while the element is still in the page.
export function pageOutline(root: string, maxLines: number): string {
  const top = root ? document.querySelector(root) : document.body
  if (!top) return '(no match)'
  const refs: Record<string, Element> = {}
  ;(window as unknown as { __rivenRefs?: Record<string, Element> }).__rivenRefs = refs
  let n = 0
  let more = 0
  let chars = 0
  const out: string[] = []
  const cut = (t: string, max: number): string => {
    const one = t.replace(/\s+/g, ' ').trim()
    return one.length > max ? one.slice(0, max) + '…' : one
  }
  const shown = (el: Element): boolean => {
    if (el.getAttribute('aria-hidden') === 'true') return false
    const cv = (el as Element & { checkVisibility?: (o?: object) => boolean }).checkVisibility
    if (cv) return cv.call(el, { visibilityProperty: true })
    const st = getComputedStyle(el)
    return st.display !== 'none' && st.visibility !== 'hidden'
  }
  const LAND: Record<string, string> = {
    NAV: 'navigation',
    MAIN: 'main',
    HEADER: 'banner',
    FOOTER: 'contentinfo',
    ASIDE: 'complementary',
    FORM: 'form',
    DIALOG: 'dialog',
    TABLE: 'table',
    UL: 'list',
    OL: 'list'
  }
  const ACT = /^(button|link|textbox|searchbox|combobox|listbox|option|checkbox|radio|switch|slider|spinbutton|tab|menuitem|menuitemcheckbox|menuitemradio|treeitem)$/
  const roleOf = (el: Element): string => {
    const r = el.getAttribute('role')
    if (r) return r
    const tag = el.tagName
    if (tag === 'A') return (el as HTMLAnchorElement).href ? 'link' : ''
    if (tag === 'BUTTON' || tag === 'SUMMARY') return 'button'
    if (tag === 'TEXTAREA') return 'textbox'
    if (tag === 'SELECT') return 'combobox'
    if (tag === 'INPUT') {
      const t = ((el as HTMLInputElement).type || 'text').toLowerCase()
      if (t === 'hidden') return ''
      if (t === 'checkbox' || t === 'radio') return t
      if (t === 'button' || t === 'submit' || t === 'reset' || t === 'image') return 'button'
      if (t === 'range') return 'slider'
      if (t === 'search') return 'searchbox'
      return 'textbox'
    }
    if (/^H[1-6]$/.test(tag)) return 'heading'
    if (tag === 'IMG') return el.getAttribute('alt') ? 'img' : ''
    if (tag === 'IFRAME') return 'iframe'
    if (LAND[tag]) return LAND[tag]
    if ((el as HTMLElement).isContentEditable && !(el.parentElement as HTMLElement | null)?.isContentEditable)
      return 'textbox'
    // Something a person clicks that says so only through a handler.
    if (el.hasAttribute('onclick') || ((el as HTMLElement).tabIndex >= 0 && el.hasAttribute('tabindex')))
      return 'clickable'
    return ''
  }
  const nameOf = (el: Element, role: string): string => {
    const lab = el.getAttribute('aria-label')
    if (lab) return lab
    const by = el.getAttribute('aria-labelledby')
    if (by) {
      const t = by
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent ?? '')
        .join(' ')
      if (t.trim()) return t
    }
    if (role === 'img') return el.getAttribute('alt') ?? ''
    if (role === 'iframe') return el.getAttribute('title') || el.getAttribute('src') || ''
    const input = el as HTMLInputElement
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') {
      const l = input.labels?.[0]?.textContent
      if (l?.trim()) return l
      if (el.tagName === 'INPUT' && role === 'button' && input.value) return input.value
      return input.placeholder || el.getAttribute('title') || el.getAttribute('name') || ''
    }
    if (ACT.test(role) || role === 'heading' || role === 'clickable') {
      const t = (el as HTMLElement).innerText || el.textContent || ''
      // A link or button that is only a picture is named by the picture.
      return t.trim() ? t : el.getAttribute('title') || el.querySelector('img[alt]')?.getAttribute('alt') || ''
    }
    return ''
  }
  const stateOf = (el: Element, role: string): string => {
    const bits: string[] = []
    const input = el as HTMLInputElement
    if (role === 'heading') bits.push('level=' + (el.getAttribute('aria-level') || el.tagName.slice(1)))
    if (role === 'link') {
      const h = el.getAttribute('href') || ''
      if (h && !/^javascript:/i.test(h)) bits.push('href=' + cut(h, 80))
    }
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
      if (role === 'checkbox' || role === 'radio') {
        if (input.checked) bits.push('checked')
      } else if (role !== 'button' && input.type !== 'password' && input.value)
        bits.push('value=' + JSON.stringify(cut(input.value, 60)))
      if (role === 'textbox' && el.tagName === 'INPUT' && input.type !== 'text') bits.push('type=' + input.type)
    }
    if (el.tagName === 'SELECT') {
      const sel = el as HTMLSelectElement
      const cur = sel.selectedOptions[0]
      if (cur) bits.push('value=' + JSON.stringify(cut(cur.text, 60)))
      bits.push(
        'options=' +
          JSON.stringify(
            Array.from(sel.options)
              .slice(0, 12)
              .map((o) => cut(o.text, 30))
          )
      )
    }
    for (const k of ['checked', 'expanded', 'selected', 'pressed', 'current']) {
      const v = el.getAttribute('aria-' + k)
      if (v && v !== 'false') bits.push(v === 'true' ? k : k + '=' + v)
    }
    if (input.disabled || el.getAttribute('aria-disabled') === 'true') bits.push('disabled')
    return bits.length ? ' [' + bits.join(' ') + ']' : ''
  }
  const line = (depth: number, text: string): void => {
    // The answer is cut at 8000 characters: stop short of it, and say so.
    if (out.length >= maxLines || chars > 7400) more++
    else {
      const l = '  '.repeat(Math.min(depth, 8)) + text
      chars += l.length + 1
      out.push(l)
    }
  }
  const walk = (node: Node, depth: number, quiet: boolean): void => {
    if (node.nodeType === 3) {
      // Text under a named control or heading is already its name.
      const t = quiet ? '' : cut(node.nodeValue ?? '', 160)
      // Separators ("|", "·") between links say nothing.
      if (t && /[\p{L}\p{N}]/u.test(t)) line(depth, 'text ' + JSON.stringify(t))
      return
    }
    if (node.nodeType !== 1) return
    const el = node as Element
    const tag = el.tagName
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'TEMPLATE' || tag === 'HEAD') return
    if (!shown(el)) return
    const role = roleOf(el)
    let next = depth
    let hush = quiet
    if (role && role !== 'presentation' && role !== 'none') {
      const acts = ACT.test(role) || role === 'clickable'
      // A control inside a control (an icon in a button) adds nothing.
      if (!(quiet && !acts)) {
        const name = cut(nameOf(el, role), 100)
        let ref = ''
        if (acts) {
          const id = 'e' + ++n
          refs[id] = el
          ref = ' @' + id
        }
        // An unnamed landmark or list is only worth a line for its children.
        const group = !acts && role !== 'heading' && role !== 'img' && role !== 'iframe'
        if (!group || name || el.children.length)
          line(depth, role + (name ? ' ' + JSON.stringify(name) : '') + ref + stateOf(el, role))
        next = depth + 1
        if (acts || role === 'heading') hush = true
      }
    }
    // A label's text is the name of its control, on the control's own line.
    if (tag === 'LABEL') hush = true
    if (tag === 'IFRAME' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'SVG' || tag === 'svg') return
    const kids = (el as HTMLElement).shadowRoot ? (el as HTMLElement).shadowRoot!.childNodes : el.childNodes
    for (let i = 0; i < kids.length; i++) walk(kids[i], next, hush)
  }
  walk(top, 0, false)
  if (more) out.push('… (' + more + ' more lines: pass a selector to read one part)')
  return out.length ? out.join('\n') : '(nothing to show)'
}

// capture: record what the page writes to its console and what it requests,
// for riven_browser_logs. Installed only when an agent asks (and from then on
// at the start of each document of that tab), because a wrapped console shows
// this script as the source of every line in the inspector.
export function pageCapture(): string {
  type Cap = { console: unknown[]; network: unknown[] }
  const w = window as unknown as { __rivenCap?: Cap }
  if (w.__rivenCap) return 'on'
  const cap: Cap = { console: [], network: [] }
  Object.defineProperty(w, '__rivenCap', { value: cap, enumerable: false, configurable: true })
  const MAX = 300
  const push = (list: unknown[], e: unknown): void => {
    list.push(e)
    if (list.length > MAX) list.shift()
  }
  const show = (v: unknown): string => {
    try {
      if (typeof v === 'string') return v
      // WebKit's stack has no message in it.
      if (v instanceof Error) return String(v) + (v.stack ? '\n' + v.stack : '')
      const j = JSON.stringify(v)
      return j === undefined ? String(v) : j
    } catch {
      return String(v)
    }
  }
  const note = (level: string, text: string): void => {
    try {
      push(cap.console, { t: Date.now(), level: level, text: text.slice(0, 2000) })
    } catch {
      // never let the recorder break the page
    }
  }
  const con = console as unknown as Record<string, (...a: unknown[]) => void>
  const levels = ['log', 'info', 'warn', 'error', 'debug']
  for (let i = 0; i < levels.length; i++) {
    const level = levels[i]
    const orig = con[level]
    if (typeof orig !== 'function') continue
    con[level] = function (this: unknown) {
      const a = Array.prototype.slice.call(arguments) as unknown[]
      note(level, a.map(show).join(' '))
      return orig.apply(this, a)
    }
  }
  window.addEventListener(
    'error',
    (ev) => {
      const tgt = ev.target as (Element & { src?: string; href?: string }) | null
      if (tgt && tgt !== (window as unknown) && tgt.tagName)
        note('error', 'failed to load <' + tgt.tagName.toLowerCase() + '> ' + (tgt.src || tgt.href || ''))
      else {
        const e = ev as ErrorEvent
        note('error', 'uncaught: ' + (e.message || show(e.error)) + ' (' + e.filename + ':' + e.lineno + ')')
      }
    },
    true
  )
  window.addEventListener('unhandledrejection', (ev) => {
    note('error', 'unhandled rejection: ' + show((ev as PromiseRejectionEvent).reason))
  })
  const req = (method: string, url: string): { end: (status: number, err?: string) => void } => {
    const t0 = Date.now()
    return {
      end: (status, err) => {
        try {
          push(cap.network, {
            t: t0,
            method: method.toUpperCase(),
            url: String(url).slice(0, 500),
            status: status,
            ms: Date.now() - t0,
            error: err
          })
        } catch {
          // as above
        }
      }
    }
  }
  const origFetch = window.fetch
  if (typeof origFetch === 'function') {
    window.fetch = function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
      let method = 'GET'
      let url = ''
      try {
        const r = input as Request
        url = typeof input === 'string' ? input : r.url || String(input)
        method = init?.method || (typeof input === 'object' && r.method) || 'GET'
      } catch {
        // an odd argument: fetch itself will say so
      }
      const h = req(method, url)
      const p = origFetch.apply(this as typeof globalThis, [input, init] as Parameters<typeof fetch>)
      p.then(
        (res) => h.end(res.status),
        (e) => h.end(0, String(e))
      )
      return p
    }
  }
  const X = window.XMLHttpRequest
  if (X) {
    const open = X.prototype.open
    const send = X.prototype.send
    type Marked = XMLHttpRequest & { __rivenReq?: [string, string] }
    X.prototype.open = function (this: Marked, method: string, url: string | URL) {
      this.__rivenReq = [method, String(url)]
      return open.apply(this, arguments as unknown as Parameters<typeof open>)
    }
    X.prototype.send = function (this: Marked) {
      const m = this.__rivenReq
      if (m) {
        const h = req(m[0], m[1])
        this.addEventListener('loadend', () => h.end(this.status, this.status === 0 ? 'failed or blocked' : undefined))
      }
      return send.apply(this, arguments as unknown as Parameters<typeof send>)
    }
  }
  return 'started'
}

// logs: what pageCapture recorded, newest last. '(off)' when it is not
// installed in this document.
export function pageLogs(kind: string, pattern: string, clear: boolean): string {
  type Con = { t: number; level: string; text: string }
  type Net = { t: number; method: string; url: string; status: number; ms: number; error?: string }
  const cap = (window as unknown as { __rivenCap?: { console: Con[]; network: Net[] } }).__rivenCap
  if (!cap) return '(off)'
  const at = (t: number): string => new Date(t).toTimeString().slice(0, 8)
  let lines =
    kind === 'network'
      ? cap.network.map(
          (e) => at(e.t) + ' ' + e.method + ' ' + (e.error ? 'FAILED (' + e.error + ')' : e.status) + ' ' + e.ms + 'ms ' + e.url
        )
      : cap.console.map((e) => at(e.t) + ' [' + e.level + '] ' + e.text)
  if (pattern) {
    let re: RegExp | null = null
    try {
      re = new RegExp(pattern, 'i')
    } catch {
      // not a pattern: match it as text
    }
    const low = pattern.toLowerCase()
    lines = lines.filter((l) => (re ? re.test(l) : l.toLowerCase().indexOf(low) >= 0))
  }
  const total = lines.length
  if (clear) {
    cap.console.length = 0
    cap.network.length = 0
  }
  if (!total) return '(none)'
  const tail = lines.slice(-80)
  return (total > tail.length ? '… (' + (total - tail.length) + ' earlier lines)\n' : '') + tail.join('\n')
}

export const pageCall = (fn: (...a: never[]) => string, ...args: unknown[]): string =>
  `(${fn.toString()})(${args.map((a) => JSON.stringify(a)).join(',')})`
