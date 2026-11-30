// The done light, drawn on the frame the active group actually shows: the active
// tab's sides and top, the strip's bottom line either side of the tab, and the
// panel body's sides and bottom. A group whose panel is done gets an SVG path with
// exactly that outline; a dash runs round it, once per spin, for as long as the
// done state lasts (the same duration as the body ring it replaces).
//
// The path is rebuilt from the live rectangles, so it follows the tab's width and
// position when tabs change or the window resizes.

const NS = 'http://www.w3.org/2000/svg'
const LIGHT = 'group-light'

function outline(g: HTMLElement, svg: SVGSVGElement): void {
  const gr = g.getBoundingClientRect()
  const strip = g.querySelector<HTMLElement>(':scope > .dv-tabs-and-actions-container')
  const tab = strip?.querySelector<HTMLElement>('.dv-tab.dv-active-tab')
  const W = gr.width
  const H = gr.height
  const sr = strip?.getBoundingClientRect()
  const tr = tab?.getBoundingClientRect()
  const stripBottom = sr ? sr.bottom - gr.top : 28
  const tabL = tr ? tr.left - gr.left : 0
  const tabR = tr ? tr.right - gr.left : 0
  const tabT = tr ? tr.top - gr.top : 0
  const i = 0.5
  // Clockwise from the tab's left foot: up the tab, across its top, down its right
  // side to the strip line, then the strip line, the body's right side, its bottom,
  // its left side, and back along the strip line to the tab's left foot.
  const d = [
    `M ${tabL + i} ${stripBottom}`,
    `L ${tabL + i} ${tabT + i}`,
    `L ${tabR - i} ${tabT + i}`,
    `L ${tabR - i} ${stripBottom}`,
    `L ${W - i} ${stripBottom}`,
    `L ${W - i} ${H - i}`,
    `L ${i} ${H - i}`,
    `L ${i} ${stripBottom}`,
    `L ${tabL + i} ${stripBottom}`,
    'Z',
  ].join(' ')
  svg.setAttribute('width', String(W))
  svg.setAttribute('height', String(H))
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`)
  const path = svg.querySelector('path')!
  path.setAttribute('d', d)
}

function sync(): void {
  const groups = document.querySelectorAll<HTMLElement>('.workbench .dv-groupview')
  groups.forEach((g) => {
    const done = !!g.querySelector(':scope > .dv-content-container .chat-ring')
    let svg = g.querySelector<SVGSVGElement>(`:scope > svg.${LIGHT}`)
    if (!done) {
      svg?.remove()
      return
    }
    if (!svg) {
      svg = document.createElementNS(NS, 'svg')
      svg.setAttribute('class', LIGHT)
      svg.setAttribute('aria-hidden', 'true')
      const path = document.createElementNS(NS, 'path')
      path.setAttribute('pathLength', '100')
      svg.appendChild(path)
      g.appendChild(svg)
    }
    outline(g, svg)
  })
}

// Keeps the light on every done group. Re-runs when the DOM changes (a tab opens,
// a panel finishes) and on resize; cheap, since it only walks the group list.
export function startGroupFrameLight(): () => void {
  let queued = false
  const schedule = (): void => {
    if (queued) return
    queued = true
    requestAnimationFrame(() => {
      queued = false
      sync()
    })
  }
  const mo = new MutationObserver(schedule)
  mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] })
  window.addEventListener('resize', schedule)
  schedule()
  return () => {
    mo.disconnect()
    window.removeEventListener('resize', schedule)
    document.querySelectorAll(`.${LIGHT}`).forEach((el) => el.remove())
  }
}
