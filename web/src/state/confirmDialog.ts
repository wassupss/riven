import { create } from 'zustand'

// A plain yes/no-style confirmation, asked of the person before something risky
// runs (a database write). It is its own dialog: not the chat's question card, and
// not tied to any conversation, so it shows whichever pane the call came from.
export interface ConfirmRequest {
  id: string
  title: string
  body: string
  // The first option is the affirmative one; the last is what Esc and an outside
  // click answer (a dismissal is a refusal, so it must be the cancel option).
  options: string[]
  resolve: (choice: string) => void
}

interface ConfirmState {
  pending: ConfirmRequest[]
  // Returns the request's id, for drop.
  ask: (req: Omit<ConfirmRequest, 'id'>) => string
  // The call that asked is gone (cancelled, timed out): take its dialog down.
  // Answering it would run nothing, and it would hold up the next request.
  drop: (id: string) => void
  answer: (id: string, choice: string) => void
}

export const useConfirmDialog = create<ConfirmState>((set, get) => ({
  pending: [],
  ask: (req) => {
    const id = Math.random().toString(36).slice(2)
    set((s) => ({ pending: [...s.pending, { ...req, id }] }))
    return id
  },
  drop: (id) => set((s) => ({ pending: s.pending.filter((p) => p.id !== id) })),
  answer: (id, choice) => {
    const r = get().pending.find((p) => p.id === id)
    if (!r) return
    set((s) => ({ pending: s.pending.filter((p) => p.id !== id) }))
    r.resolve(choice)
  }
}))
