import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { DockviewPanelApi } from 'dockview-core'

// The travelling ring a finished (or waiting) pane wears. It runs round the whole
// dock card, head included, so it turns the card's four round corners: the pane's
// body is square at the top (it sits under the head) and is drawn outside its
// group (dockview's overlay layer), so a ring drawn there could only trace a box.
// The ring is therefore put into the group's own element.
//
// While a card wears a ring, it drops the focus colour from its edge: the two
// lines run along the same sides, and the ring is the one that has something to
// say. Only a pane that is showing puts its ring on the card: a ring behind
// another tab is not the card's.
export function DoneRing({ api }: { api?: DockviewPanelApi }): JSX.Element | null {
  const [host, setHost] = useState<HTMLElement | null>(null)
  useEffect(() => {
    if (!api) return
    const sync = (): void => setHost(api.isVisible ? (api.group?.element ?? null) : null)
    sync()
    const subs = [api.onDidGroupChange(sync), api.onDidVisibilityChange(sync)]
    return () => {
      for (const s of subs) s.dispose()
    }
  }, [api])
  useEffect(() => {
    if (!host) return
    host.dataset.rings = String(Number(host.dataset.rings ?? 0) + 1)
    return () => {
      const n = Number(host.dataset.rings ?? 0) - 1
      if (n > 0) host.dataset.rings = String(n)
      else delete host.dataset.rings
    }
  }, [host])
  // Outside a dock (no api) the ring wraps whatever holds it, as before.
  if (!api) return <span className="chat-ring" aria-hidden />
  return host ? createPortal(<span className="chat-ring" aria-hidden />, host) : null
}
