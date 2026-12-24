// Which models each CLI can be asked for.
//
// One list, because there were three: the chat pane's picker, the agent-group
// panel's member form, and the tool descriptions. They drifted — the group panel
// offered opus/sonnet/haiku and nothing else, so a team could not be given fable
// or any Codex model from the UI at all, even though a pane created by an agent
// could run them.
export type Cli = 'claude' | 'codex'

export const CLAUDE_MODELS = ['default', 'fable', 'opus', 'sonnet', 'haiku']
// Codex's own ids. "default" is the account's. This list is only what is
// offered until Codex's own list has been read (setCodexModels): its models
// change with every release and by plan, and a list written here went stale
// (it still offered gpt-5.5 when the picker had moved on to the 6 family).
export const CODEX_MODELS = ['default', 'gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.1-terra', 'gpt-6-luna']

let codexModels: string[] = CODEX_MODELS
const codexLabels = new Map<string, string>()

/** What Codex's model picker lists on this machine (usage:codex reads it). */
export function setCodexModels(list: Array<{ value: string; label: string }> | null | undefined): void {
  if (!list?.length) return
  codexModels = ['default', ...list.map((m) => m.value).filter((v) => v !== 'default')]
  codexLabels.clear()
  for (const m of list) codexLabels.set(m.value, m.label)
}

/** Codex's name for one of its models ("GPT-6.2-Sol"), or the id itself. */
export function codexModelLabel(value: string): string {
  return codexLabels.get(value) ?? value
}

/** The live model can arrive before the account catalog, or be absent from it. */
export function codexRuntimeLabel(id: string, effort?: string | null): string {
  const name = codexLabels.get(id) ?? id.replace(/^gpt-([0-9.]+)-([a-z])/, (_, version, first) =>
    `GPT-${version}-${first.toUpperCase()}`)
  return effort ? `${name} · ${effort}` : name
}

export function modelsFor(cli: Cli | string | null | undefined): string[] {
  return cli === 'codex' ? codexModels : CLAUDE_MODELS
}

/** A model picked for one CLI means nothing to the other: fall back to default. */
export function modelForCli(model: string | null | undefined, cli: Cli): string {
  const m = model ?? 'default'
  if (modelsFor(cli).includes(m)) return m
  // A Codex model picked earlier that the list no longer shows (or that was
  // set before the list was read) is still Codex's to accept or refuse.
  if (cli === 'codex' && /^(gpt|codex|o\d)[\w.-]*$/.test(m)) return m
  // A version pinned from the catalog ("claude-opus-5") is a Claude model too.
  if (cli === 'claude' && isPinnedClaude(m)) return m
  return 'default'
}

// ---- what the aliases mean -------------------------------------------------
//
// The aliases above say nothing about versions; the CLI's own model list does
//. Everything below turns that list into labels, and falls
// back to the bare alias when the list is not available — offline, logged out,
// or under e2e, where the CLI is withheld.

export interface ModelInfo {
  value: string
  resolvedModel?: string
  displayName: string
  description?: string
}

export function isPinnedClaude(m: string): boolean {
  return /^claude-[a-z]+-\d/.test(m)
}

/**
 * "claude-opus-5-5[1m]" → "Opus 5.5", "claude-haiku-4-5-20251001" → "Haiku 4.5".
 * For when the catalog has no entry: the old formatter turned every dash into a
 * space, which read as "opus 5 5".
 */
export function prettyModelId(raw: string): string {
  const id = raw.replace(/\[.*\]$/, '')
  const m = /^claude-([a-z]+)((?:-\d+)*)/.exec(id)
  if (!m) return id.replace(/^gpt-/, 'GPT-')
  const family = m[1].charAt(0).toUpperCase() + m[1].slice(1)
  // Version parts, minus a trailing 8-digit snapshot date.
  const parts = m[2].split('-').filter(Boolean).filter((p) => p.length < 8)
  return parts.length ? `${family} ${parts.join('.')}` : family
}

/** The catalog entry an alias or id stands for, if the catalog knows it. */
export function entryFor(value: string, catalog: ModelInfo[] | null): ModelInfo | null {
  if (!catalog?.length) return null
  const exact = catalog.find((e) => e.value === value)
  if (exact) return exact
  // "fable" is accepted by the CLI but listed only by its pinned id: take the
  // first (newest) entry of that family.
  if (/^[a-z]+$/.test(value)) {
    return catalog.find((e) => new RegExp(`^claude-${value}-`).test(e.resolvedModel ?? e.value)) ?? null
  }
  return catalog.find((e) => e.resolvedModel === value) ?? null
}

/** A human name for what `value` runs: "Opus 5.5", or the alias when unknown. */
export function modelLabel(value: string, catalog: ModelInfo[] | null): string {
  const e = entryFor(value, catalog)
  // New Claude Code builds report bare family names in displayName.
  // resolvedModel carries the actual release, including for "default".
  if (e?.resolvedModel && isPinnedClaude(e.resolvedModel)) {
    const name = prettyModelId(e.resolvedModel)
    return value === 'default' ? `default · ${name}` : name
  }
  if (value === 'default') return 'default'
  return e?.displayName ?? (isPinnedClaude(value) ? prettyModelId(value) : value)
}

/**
 * Versions the user can pin on purpose: catalog entries that are not what one of
 * the aliases already resolves to (those are listed once, by alias).
 */
export function pinnedModels(catalog: ModelInfo[] | null): ModelInfo[] {
  if (!catalog?.length) return []
  const viaAlias = new Set(
    CLAUDE_MODELS.map((a) => entryFor(a, catalog)?.resolvedModel).filter((x): x is string => !!x)
  )
  return catalog.filter((e) => isPinnedClaude(e.value) && !viaAlias.has(e.resolvedModel ?? e.value))
}
