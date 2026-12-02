// The pieces of riven's browser tools (state/mcpTools.ts) that do not need the
// app: what a typed address becomes, and the functions that run INSIDE the page
// for a click and a fill. Those two are sent to the page as their own source,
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
  const el = document.querySelector(sel) as HTMLElement | null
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
  const el = document.querySelector(sel) as HTMLElement | null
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

export const pageCall = (fn: (...a: never[]) => string, ...args: unknown[]): string =>
  `(${fn.toString()})(${args.map((a) => JSON.stringify(a)).join(',')})`
