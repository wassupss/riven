import * as monaco from 'monaco-editor'
import type { HighlighterCore, ThemeInput } from 'shiki/core'
import { addEditorAssociations, grammars, languageForPath } from './languages'
import { onShikiTheme } from '../state/themes'
import { onSeeThroughChange, seeThroughActive } from '../lib/editorSeeThrough'

// Monaco's built-in tokenizer doesn't understand JSX and mis-colors it. We swap
// in Shiki (the same TextMate grammars + themes VSCode uses) so .tsx/.jsx and
// everything else colorize exactly like VSCode.
//
// All of it is lazy. Shiki starts when the first editor asks for a theme
// (editorTheme), not at boot: building the highlighter with every grammar up
// front left ~130MB of startup garbage that JSC kept while the app sat idle.
// Grammars then load one language at a time, the first time Monaco tokenizes a
// model in that language.

// JSX/TSX aren't first-class Monaco languages — register them so we can attach
// the JSX-aware grammar and a sensible editing config.
const TS_LANG_CONFIG: monaco.languages.LanguageConfiguration = {
  comments: { lineComment: '//', blockComment: ['/*', '*/'] },
  brackets: [
    ['{', '}'],
    ['[', ']'],
    ['(', ')']
  ],
  autoClosingPairs: [
    { open: '{', close: '}' },
    { open: '[', close: ']' },
    { open: '(', close: ')' },
    { open: '"', close: '"' },
    { open: "'", close: "'" },
    { open: '`', close: '`' }
  ],
  surroundingPairs: [
    { open: '{', close: '}' },
    { open: '[', close: ']' },
    { open: '(', close: ')' },
    { open: '"', close: '"' },
    { open: "'", close: "'" },
    { open: '`', close: '`' },
    { open: '<', close: '>' }
  ]
}

function registerLang(id: string, extensions: string[], config = TS_LANG_CONFIG): void {
  if (!monaco.languages.getLanguages().some((l) => l.id === id)) {
    monaco.languages.register({ id, extensions })
    monaco.languages.setLanguageConfiguration(id, config)
  }
}

// Dark themes plus the light themes the light app-themes map to. Shiki theme
// JSON is lazy-loaded per theme, so adding light entries costs nothing until
// a light app-theme is activated.
const SHIKI_THEMES: ThemeInput[] = [
  () => import('@shikijs/themes/vesper'),
  () => import('@shikijs/themes/night-owl'),
  () => import('@shikijs/themes/kanagawa-wave'),
  () => import('@shikijs/themes/houston'),
  () => import('@shikijs/themes/dark-plus'),
  () => import('@shikijs/themes/github-light'),
  () => import('@shikijs/themes/solarized-light')
]

// JSX/TSX and the languages Monaco has no built-in for are registered as soon
// as this module loads (cheap, Monaco only), so a model created before Shiki is
// up still gets the right language id and is colorized once its grammar lands.
// (dockerfile/shell/cpp/ini/xml/graphql/csharp/ruby/php/swift/kotlin are
// Monaco built-ins already; Shiki matches them via id/alias.)
registerLang('tsx', ['.tsx'])
registerLang('jsx', ['.jsx'])
registerLang('toml', ['.toml'])
// Monaco groups Terraform with HCL. Give Terraform its own Shiki grammar.
registerLang('terraform', ['.tf', '.tfvars'], {
  comments: { lineComment: '#', blockComment: ['/*', '*/'] },
  brackets: [['{', '}'], ['[', ']'], ['(', ')']],
  autoClosingPairs: [
    { open: '{', close: '}' },
    { open: '[', close: ']' },
    { open: '(', close: ')' },
    { open: '"', close: '"', notIn: ['string'] }
  ]
})
registerLang('vue', ['.vue'])
registerLang('svelte', ['.svelte'])
registerLang('make', [])
const builtins = monaco.languages.getLanguages()
addEditorAssociations(builtins)
const registered = new Set(builtins.map((lang) => lang.id))

// Monaco rebuilds its language associations on registration. Pay that cost
// only once for each extra language actually used by a file or a diff.
export function editorLanguage(path: string, content: string): string {
  const id = languageForPath(path, content)
  const grammar = grammars.get(id)
  if (grammar && !registered.has(id)) {
    monaco.languages.register({ id, aliases: [grammar.name] })
    registered.add(id)
  }
  return id
}

let started: Promise<void> | null = null
let shikiReady = false
let currentTheme = 'vesper'

// After Shiki takes over Monaco's theme registry, the built-in 'vs-dark' no
// longer exists — creating an editor with it throws. Editors ask this for the
// currently-valid theme name. Every editor asks before it is created, so this
// is also what starts Shiki: an app that never opens an editor never pays for it.
export function editorTheme(): string {
  void initHighlighting()
  return shikiReady ? currentTheme : 'vs-dark'
}

// Called by the theme system; applies immediately if Shiki is ready.
export function setShikiTheme(name: string): void {
  currentTheme = name
  if (shikiReady) {
    defineCurrent()
    monaco.editor.setTheme(name)
  }
}

// ---- see-through editor (panel background image) ----------------------------
// Monaco themes are global (defineTheme/setTheme, and a per-instance `theme`
// option too, restyle every editor), so one editor cannot get its own. The
// text area, gutter and margins are cleared per panel in CSS (styles/panel-
// background.css, only inside a panel that has a background). The minimap is
// a canvas painted from the theme, so the current theme is redefined (same
// name, same token rules) with transparent backgrounds while at least one such
// panel is mounted (lib/editorSeeThrough), and back to Shiki's own colors when
// none is. Every other editor keeps the solid --bg styles.css forces on it, so
// it looks the same either way. Only runs when that flips or the theme changes.
let transparent = seeThroughActive()
let themeSource: ((name: string) => monaco.editor.IStandaloneThemeData) | null = null

const CLEAR = '#00000000'
export function clearBackgrounds(t: monaco.editor.IStandaloneThemeData): monaco.editor.IStandaloneThemeData {
  const bg = t.colors['editor.background']
  return {
    ...t,
    colors: {
      ...t.colors,
      'editor.background': CLEAR,
      'editorGutter.background': CLEAR,
      'minimap.background': CLEAR,
      // Sticky scroll lies over code: it keeps a solid background to stay legible.
      ...(bg ? { 'editorStickyScroll.background': bg, 'editorStickyScrollGutter.background': bg } : {})
    }
  }
}

function defineCurrent(): void {
  const base = themeSource?.(currentTheme)
  if (base) monaco.editor.defineTheme(currentTheme, transparent ? clearBackgrounds(base) : base)
}

onSeeThroughChange((want) => {
  if (want === transparent) return
  transparent = want
  if (!shikiReady) return
  defineCurrent()
  monaco.editor.setTheme(currentTheme)
})
// The theme system calls in through this hook rather than importing this module
// (see onShikiTheme), so windows without an editor never load Monaco.
onShikiTheme(setShikiTheme)

// Starts Shiki once (later calls get the same promise). Colors swap in on every
// open editor when it resolves; until then they show Monaco's plain vs-dark.
export function initHighlighting(): Promise<void> {
  started ??= start()
  return started
}

async function start(): Promise<void> {
  try {
    const [{ createHighlighterCore }, { createOnigurumaEngine }, { shikiToMonaco, textmateThemeToMonacoTheme }] = await Promise.all([
      import('shiki/core'),
      import('shiki/engine/oniguruma'),
      import('@shikijs/monaco')
    ])
    const engine = await createOnigurumaEngine(import('shiki/wasm'))
    const create = (ids: string[]) => createHighlighterCore({
      engine,
      themes: SHIKI_THEMES,
      langs: ids.map((id) => grammars.get(id)!.import)
    })
    const highlighter = await attach(create, shikiToMonaco)
    themeSource = (name) => textmateThemeToMonacoTheme(highlighter.getTheme(name)) as monaco.editor.IStandaloneThemeData
    shikiReady = true
    defineCurrent()
    monaco.editor.setTheme(currentTheme)
  } catch (e) {
    console.error('[shiki] highlighting init failed', e)
  }
}

// Keep Monaco's current tokenizer until the requested TextMate grammar is ready.
async function attach(
  create: (ids: string[]) => Promise<HighlighterCore>,
  shikiToMonaco: (h: HighlighterCore, m: typeof monaco) => void
): Promise<HighlighterCore> {
  let highlighter = await create([])
  // Collect the provider factories without registering every Shiki language
  // in Monaco. A single model listener handles future files of all languages.
  const providers = new Map<string, Parameters<typeof monaco.languages.setTokensProvider>[1]>()
  const ids = Array.from(grammars.keys())
  // The bridge wraps Monaco's create/setTheme. Install it once and let it
  // follow the current registry without retaining the initial one.
  const view = new Proxy({} as HighlighterCore, {
    get(_, prop) {
      if (prop === 'getLoadedLanguages') return () => ids
      return Reflect.get(highlighter, prop)
    }
  })
  shikiToMonaco(view, {
    ...monaco,
    languages: {
      ...monaco.languages,
      getLanguages: () => ids.map((id) => ({ id })),
      setTokensProvider(id, provider) {
        providers.set(id, provider)
        return { dispose: () => providers.delete(id) }
      }
    }
  })

  const installed = new Map<string, monaco.IDisposable>()
  const loading = new Set<string>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let revision = 0

  // Shiki can only dispose a whole registry. After a quiet minute, rebuild
  // with the open languages if enough are stale, or release all on last close.
  // Avoid rebuilding when switching between a handful of files.
  async function compact(): Promise<void> {
    if (!installed.size || loading.size) return
    const active = new Set(monaco.editor.getModels().map((m) => m.getLanguageId()))
    const keep = [...installed.keys()].filter((id) => active.has(id))
    if (keep.length && installed.size - keep.length < 8) return
    const version = revision
    const next = await create(keep)
    if (version !== revision) {
      next.dispose()
      return
    }
    next.setTheme(currentTheme)
    const previous = highlighter
    highlighter = next
    // New tokenizers start with fresh rule stacks. Replace before unregistering
    // so active editors never see a missing provider.
    for (const [id, old] of installed) {
      if (active.has(id)) installed.set(id, monaco.languages.setTokensProvider(id, providers.get(id)!))
      else installed.delete(id)
      old.dispose()
    }
    previous.dispose()
  }

  function scheduleCleanup(): void {
    revision++
    clearTimeout(timer)
    timer = setTimeout(() => {
      void compact().catch((error) => console.error('[shiki] cleanup failed', error))
    }, 60_000)
  }

  const install = (model: monaco.editor.ITextModel): void => {
    const id = model.getLanguageId()
    const provider = providers.get(id)
    if (!provider || installed.has(id) || loading.has(id)) return
    revision++
    loading.add(id)
    void highlighter.loadLanguage(grammars.get(id)!.import)
      .then(() => {
        installed.set(id, monaco.languages.setTokensProvider(id, provider))
      })
      .catch((error) => console.error(`[shiki] grammar ${id} failed to load`, error))
      .finally(() => {
        loading.delete(id)
        scheduleCleanup()
      })
  }
  monaco.editor.onDidCreateModel((model) => {
    scheduleCleanup()
    install(model)
  })
  monaco.editor.onWillDisposeModel(scheduleCleanup)
  monaco.editor.onDidChangeModelLanguage(({ model }) => {
    scheduleCleanup()
    install(model)
  })
  monaco.editor.getModels().forEach(install)
  return view
}
