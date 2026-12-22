import { useEffect } from 'react'
import { create } from 'zustand'
import type { ModelInfo } from '../lib/models'

// The CLI's model list, per account profile (config dir), fetched on first use.
// Every picker reads it through useClaudeCatalog so there is one fetch per
// profile, not one per open pane.

interface CatalogState {
  /** undefined = not asked yet; a failed ask leaves it undefined so it is retried. */
  byDir: Record<string, ModelInfo[] | undefined>
}

const useCatalog = create<CatalogState>(() => ({ byDir: {} }))
const inflight = new Set<string>()
const stale = new Set<string>()
const refreshAfterLoad = new Set<string>()

// Keep the previous labels on screen. Closing a chat never spawns a CLI:
// the next consumer of this profile will refresh the list once.
export function invalidateClaudeCatalog(configDir?: string): void {
  stale.add(configDir ?? '')
}

export function ensureClaudeCatalog(configDir?: string): void {
  const key = configDir ?? ''
  if (inflight.has(key) || (!stale.has(key) && useCatalog.getState().byDir[key])) return
  stale.delete(key)
  inflight.add(key)
  window.api.models
    .claude(configDir)
    .then((models) => {
      if (!models?.length) {
        stale.add(key)
        return
      }
      useCatalog.setState((s) => ({ byDir: { ...s.byDir, [key]: models } }))
    })
    .catch(() => stale.add(key))
    .finally(() => {
      inflight.delete(key)
      if (refreshAfterLoad.delete(key)) ensureClaudeCatalog(configDir)
    })
}

// An installed update also reaches already visible pickers. Multiple panes
// may announce the same binary; the native cache shares that result.
export function refreshClaudeCatalogs(activeProfiles: Iterable<string>): void {
  const active = new Set(activeProfiles)
  for (const key of new Set([...Object.keys(useCatalog.getState().byDir), ...inflight])) {
    invalidateClaudeCatalog(key)
    if (!active.has(key)) continue
    if (inflight.has(key)) refreshAfterLoad.add(key)
    else ensureClaudeCatalog(key || undefined)
  }
}

export function useClaudeCatalog(configDir?: string | null): ModelInfo[] | null {
  const models = useCatalog((s) => configDir === null ? undefined : s.byDir[configDir ?? ''])
  useEffect(() => {
    if (configDir !== null) ensureClaudeCatalog(configDir)
  }, [configDir])
  return models ?? null
}

/** The same list outside React (state/remote): what is known now, asking for it if not yet. */
export function claudeCatalog(configDir?: string): ModelInfo[] | null {
  ensureClaudeCatalog(configDir)
  return useCatalog.getState().byDir[configDir ?? ''] ?? null
}
