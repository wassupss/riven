import { create } from 'zustand'

// Update status pushed from the Rust updater (tauri-plugin-updater). Drives the
// Settings → About panel and the status-bar "update ready" pill.
export type UpdateStatus =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'available'; version: string }
  | { state: 'downloading'; percent?: number; version?: string }
  | { state: 'downloaded'; version: string }
  | { state: 'upToDate' }
  | { state: 'error'; message: string }

interface UpdateState {
  status: UpdateStatus
  version: string
  ready: boolean
  init: () => void
  check: () => void
  install: () => void
}

let started = false

export const useUpdate = create<UpdateState>((set, get) => ({
  status: { state: 'idle' },
  version: '',
  ready: false,
  init: () => {
    if (started) return
    started = true
    window.api.app.version().then((version) => set({ version, ready: true }))
    window.api.update.current().then((status) => set({ status }))
    window.api.update.onStatus((status) => set({ status }))
  },
  check: () => {
    set({ status: { state: 'checking' } })
    // The check runs in Rust and only answers when it is done. Its status events
    // are not guaranteed to reach this page, so read the settled state back: a
    // page left on "checking" while an update is ready is what this prevents.
    const settle = (): void => {
      void window.api.update.current().then((status) => set({ status }))
    }
    window.api.update.check().then(settle, (e: unknown) =>
      set({ status: { state: 'error', message: e instanceof Error ? e.message : String(e) } })
    )
  },
  install: () => void window.api.update.install()
}))

// Convenience selector: an installable update is waiting.
export function updateReady(s: UpdateStatus): boolean {
  return s.state === 'downloaded'
}
