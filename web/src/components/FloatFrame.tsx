import { useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { GripHorizontal, Maximize2, Minimize2, Minus } from 'lucide-react'
import { useT } from '../i18n'
import { dragFloat, edges, fitFloat, floatBounds, type FloatHandle, type FloatRect } from '../lib/floatLayout'
import { Card, CardHeader } from './ui/card'
import { Button } from './ui/Controls'
import '../styles/float.css'

const storageKey = 'riven.float.rect.v1'
const viewport = () => floatBounds(window.innerWidth, window.innerHeight)

function readRect(): FloatRect | undefined {
  try {
    const rect = JSON.parse(localStorage.getItem(storageKey) ?? 'null')
    if (rect && [rect.left, rect.top, rect.width, rect.height].every(Number.isFinite)) return rect
  } catch { /* Storage may be unavailable. */ }
}

// Keep pointer updates local to the frame. Its chat and terminal stay mounted.
export default function FloatFrame({ open, tabs, actions, onClose, children, terminal }: {
  open: boolean
  terminal: boolean
  tabs: ReactNode
  actions: ReactNode
  onClose: () => void
  children: ReactNode
}): JSX.Element {
  const t = useT()
  const [bounds, setBounds] = useState(viewport)
  const [saved, setSaved] = useState(readRect)
  const [large, setLarge] = useState(false)
  const rect = large ? bounds : fitFloat(bounds, saved)
  const drag = useRef<{ id: number; handle: FloatHandle; x: number; y: number; start: FloatRect; next?: FloatRect } | null>(null)

  useLayoutEffect(() => {
    if (!open) return
    const resize = () => setBounds(viewport())
    resize()
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [open])

  const begin = (e: PointerEvent, handle: FloatHandle): void => {
    if (large || e.button !== 0 || !e.isPrimary) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { id: e.pointerId, handle, x: e.clientX, y: e.clientY, start: rect }
  }
  const move = (e: PointerEvent): void => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    d.next = dragFloat(bounds, d.start, d.handle, e.clientX - d.x, e.clientY - d.y)
    setSaved(d.next)
  }
  const finish = (e: PointerEvent): void => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    drag.current = null
    if (d.next) {
      try { localStorage.setItem(storageKey, JSON.stringify(d.next)) } catch { /* Keep the in-memory size. */ }
    }
  }
  const toggle = () => setLarge((v) => !v)
  const expandLabel = t(large ? 'float.restore' : 'float.maximize')
  return (
    <Card role="dialog" aria-label={t('assistant.title')} hidden={!open} data-state={open ? 'open' : 'closed'}
      className="personal-assistant fixed z-50 m-0 flex-col bg-[var(--bg)] shadow-[var(--elevation-float)] [&:not([hidden])]:flex"
      style={rect} onPointerMove={move} onLostPointerCapture={finish} onPointerUp={finish} onPointerCancel={finish}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented && !e.nativeEvent.isComposing && !terminal) {
          e.stopPropagation()
          onClose()
        }
      }}>
      <CardHeader className="float-toolbar shrink-0 gap-1 border-b border-[var(--hairline)] px-2 py-2">
        {tabs}
        <div className="grid h-7 min-w-4 flex-1 touch-none place-items-center text-[var(--fg-dim)]"
          style={{ cursor: large ? 'default' : 'grab' }} title={t('float.drag')}
          onPointerDown={(e) => begin(e, 'move')} onDoubleClick={toggle}>
          <GripHorizontal size={16} />
        </div>
        {actions}
        <Button size="sm" variant="ghost" className="w-7 px-0" title={expandLabel} aria-label={expandLabel} onClick={toggle}>
          {large ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
        </Button>
        <Button variant="ghost" size="sm" className="w-7 px-0" title={t('float.collapse')} aria-label={t('float.collapse')} onClick={onClose}>
          <Minus size={16} />
        </Button>
      </CardHeader>
      {children}
      {!large && edges.map((edge) => (
        <div key={edge} data-edge={edge} className="float-resize" title={t('float.resize')}
          style={{ cursor: edge + '-resize' }} onPointerDown={(e) => begin(e, edge)} />
      ))}
    </Card>
  )
}
