// Like a Dockview popout this hosts a React portal, never a second app/store.
let child: Window | null = null
let loading: Promise<Window | null> | null = null

export function floatDocument(): Document | null {
  return child && !child.closed ? child.document : null
}

export function openFloatWindow(): Promise<Window | null> {
  if (loading) return loading
  if (child && !child.closed) return Promise.resolve(child)
  const url = new URL('popout.html', location.href)
  url.searchParams.set('float', '1')
  const win = window.open(url.href, '_blank', 'popup,width=490,height=398')
  if (!win) return Promise.resolve(null)
  child = win
  loading = new Promise<Window | null>((resolve) => {
    const deadline = Date.now() + 5000
    const ready = (): void => {
      if (win.closed) return resolve(null)
      const doc = win.document
      if (!doc.body || doc.location.href === 'about:blank' || doc.readyState === 'loading') {
        if (Date.now() > deadline) {
          child = null
          win.close()
          return resolve(null)
        }
        window.setTimeout(ready, 25)
        return
      }
      doc.title = 'Riven Float'
      const copy = (el: Element): void => { doc.head.appendChild(el.cloneNode(true)) }
      const styles = 'style,link[rel="stylesheet"]'
      document.head.querySelectorAll(styles).forEach(copy)
      const watch = new MutationObserver((changes) => {
        if (win.closed) return watch.disconnect()
        for (const change of changes) for (const el of change.addedNodes) {
          if (el instanceof Element && el.matches(styles)) copy(el)
        }
      })
      watch.observe(document.head, { childList: true })
      win.addEventListener('pagehide', () => watch.disconnect(), { once: true })
      resolve(win)
    }
    window.setTimeout(ready, 0)
  }).finally(() => { loading = null })
  return loading
}
