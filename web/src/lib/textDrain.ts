// Typewriter drain for text that arrives in bursts. The CLI emits a whole
// sentence at a time (MEASURED: ~87 characters every ~540ms, p90 660ms), so
// showing each arrival as it lands reads as a jerk every half second. Instead the
// visible text catches up to the target at the measured input rate, which turns
// those bursts into a steady flow. Used by the CLI chat's live preview (CliChatPanel).
import { useEffect, useRef, useState } from 'react'

/** Characters to reveal this frame, given the unrevealed buffer, the frame gap and the input rate (chars/ms). */
export function revealCount(buf: string, frameMs: number, rate: number): number {
  if (!buf) return 0
  let n = Math.max(1, Math.round(rate * frameMs * 1.05))
  // Don't let a backlog build unboundedly: drain proportionally faster past a threshold.
  if (buf.length > 400) n = Math.max(n, Math.ceil(buf.length / 12))
  if (n < buf.length) {
    // Prefer breaking after a space so words don't visibly assemble.
    const sp = buf.indexOf(' ', n)
    if (sp >= 0 && sp - n <= 12) n = sp + 1
  }
  return Math.min(n, buf.length)
}

// A VT redraw (or the authoritative Markdown) can add formatting anywhere,
// or be shorter than the visible rows. Never replay a previously visible suffix.
export function reconcileShown(shown: string, goal: string, landed: boolean): string {
  if (landed && !shown) return goal
  if (goal.startsWith(shown)) return shown
  if (landed) {
    // Codex renders ** and backticks away. If the record also includes
    // unseen paragraphs, keep revealing those at the usual rate.
    const decoration = /[\s*_`~]/
    let j = 0
    for (let i = 0; i < shown.length; i++) {
      if (decoration.test(shown[i])) continue
      while (j < goal.length && decoration.test(goal[j])) j++
      // Tables, links and other structural rewrites have no reliable
      // character mapping. Commit those atomically rather than rewind.
      if (goal[j++] !== shown[i]) return goal
    }
    while (j < goal.length && decoration.test(goal[j])) j++
    return goal.slice(0, j)
  }
  if (goal.length <= shown.length) return goal
  const n = shown.length
  return goal.slice(0, n + Number(isHighSurrogate(goal.charCodeAt(n - 1))))
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff
}

export function useDrainedText(target: string | null, landed = false): string {
  const [shown, setShown] = useState('')
  const st = useRef({ shown: '', rate: 0.12, arrivedAt: 0, len: 0, last: 0, raf: 0 })

  useEffect(() => {
    const s = st.current
    const goal = target ?? ''
    if (!goal) {
      if (!s.shown && !s.len) return
      s.shown = ''
      s.len = 0
      s.arrivedAt = s.last = 0
      s.rate = 0.12
      setShown('')
      return
    }
    s.shown = reconcileShown(s.shown, goal, landed)
    const now = performance.now()
    if (goal.length > s.len) {
      // Learn the input rate from the gap since the previous arrival (EMA, 0.7/0.3).
      if (s.arrivedAt) {
        const inst = (goal.length - s.len) / Math.max(8, now - s.arrivedAt)
        s.rate = 0.7 * s.rate + 0.3 * inst
      }
      s.arrivedAt = now
      s.len = goal.length
    }
    const step = (): void => {
      s.raf = 0
      const t = performance.now()
      // Bound Markdown parsing work on long answers, including 120 Hz displays.
      const interval = goal.length > 8000 ? 64 : goal.length > 2000 ? 32 : 16
      if (s.last && t - s.last < interval - 1) {
        s.raf = requestAnimationFrame(step)
        return
      }
      const frameMs = Math.min(90, Math.max(8, t - (s.last || t)))
      s.last = t
      const rest = goal.slice(s.shown.length)
      const n = revealCount(rest, frameMs, s.rate)
      if (n > 0) {
        const end = s.shown.length + n
        s.shown = goal.slice(0, end + Number(isHighSurrogate(goal.charCodeAt(end - 1))))
        setShown(s.shown)
      }
      if (s.shown.length < goal.length) s.raf = requestAnimationFrame(step)
    }
    if (s.shown.length < goal.length) s.raf = requestAnimationFrame(step)
    else setShown(s.shown)
    return () => {
      cancelAnimationFrame(s.raf)
      s.raf = 0
    }
  }, [target, landed])

  return target ? reconcileShown(shown, target, landed) : shown
}
