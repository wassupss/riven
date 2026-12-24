// DOM overlays that paint over the page: menus, dialogs, listboxes and popper
// content. The browser pages are native views drawn above the whole web UI, so a
// page view must step aside while one of these overlaps it, or it covers the menu.
//
// Only overlays that are on screen count (a closed Radix menu is unmounted; a
// hidden workspace has no client rects). Tooltips do not: they are too small to
// matter and would flicker the page on every hover.

const OVERLAY_SELECTOR = [
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[role="listbox"]',
  '[data-radix-popper-content-wrapper]'
].join(',')

/** Rectangles of the overlays on screen right now. */
export function overlayRects(target?: HTMLElement): DOMRect[] {
  const out: DOMRect[] = []
  for (const el of document.querySelectorAll<HTMLElement>(OVERLAY_SELECTOR)) {
    if (el.getAttribute('role') === 'tooltip' || (target && el.contains(target))) continue
    if (el.getClientRects().length === 0) continue
    const r = el.getBoundingClientRect()
    if (r.width > 0 && r.height > 0) out.push(r)
  }
  return out
}

export function intersects(a: DOMRect | { left: number; top: number; right: number; bottom: number }, b: DOMRect): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
}

/**
 * Calls `onChange` whenever an overlay opens or closes (coalesced to a frame).
 * Returns the disposer.
 */
export function watchDomOverlays(onChange: () => void): () => void {
  let frame = 0
  const schedule = (): void => {
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      onChange()
    })
  }
  const mo = new MutationObserver(schedule)
  // Overlays mount and unmount (childList) or flip data-state when Radix opens them. Style and
  // class churn is not watched: that is most of the app's mutations, and it is not an overlay.
  mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['role', 'data-state'] })
  return () => {
    mo.disconnect()
    if (frame) cancelAnimationFrame(frame)
  }
}
