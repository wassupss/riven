// Is anyone able to see this window?
//
// document.visibilityState alone cannot answer it here: riven runs with
// backgroundThrottling off (so an occluded window keeps laying out its dock —
// see lifecycle.rs), and that also pins visibilityState at 'visible' while the
// window is minimised. The Rust side reports minimise/hide, and this folds the two.
//
// When main's answer changes, a 'visibilitychange' event is dispatched, so every
// existing listener re-runs — they only need to ask isPageHidden() instead of
// reading document.visibilityState.

let hiddenByMain = false

export function isPageHidden(): boolean {
  return hiddenByMain || document.visibilityState === 'hidden'
}

/**
 * Only main's word on minimise/hide, without WebKit's visibilityState. WebKit
 * reported 'hidden' for a window that was on screen, and a native page view
 * that trusted that stayed hidden until the window was switched away from and
 * back. The browser panel decides its view with this.
 */
export function isWindowHiddenByMain(): boolean {
  return hiddenByMain
}

if (typeof window !== 'undefined' && window.api?.win) {
  window.api.win.onVisibility(({ hidden }) => {
    if (hidden === hiddenByMain) return
    hiddenByMain = hidden
    document.dispatchEvent(new Event('visibilitychange'))
  })
}
