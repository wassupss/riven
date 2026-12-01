import { useEffect } from 'react'
import type { DockviewPanelApi } from 'dockview-core'

// The travelling ring a finished (or waiting) pane wears round its body. While a
// pane wears it, its dock card drops the focus colour from its edge: the two lines
// run along the same sides, and the ring is the one that has something to say.
// The body is drawn outside its group (dockview's overlay layer), so the card
// cannot see the ring from CSS; the group is told with a count instead. Only a
// pane that is showing counts: a ring behind another tab is not on the card.
export function DoneRing({ api }: { api?: DockviewPanelApi }): JSX.Element {
  useEffect(() => {
    if (!api) return
    const mark = (el: HTMLElement | undefined, by: number): void => {
      if (!el) return
      const n = Number(el.dataset.rings ?? 0) + by
      if (n > 0) el.dataset.rings = String(n)
      else delete el.dataset.rings
    }
    let el: HTMLElement | undefined
    const sync = (): void => {
      const next = api.isVisible ? api.group?.element : undefined
      if (next === el) return
      mark(el, -1)
      el = next
      mark(el, 1)
    }
    sync()
    const subs = [api.onDidGroupChange(sync), api.onDidVisibilityChange(sync)]
    return () => {
      for (const s of subs) s.dispose()
      mark(el, -1)
    }
  }, [api])
  return <span className="chat-ring" aria-hidden />
}
