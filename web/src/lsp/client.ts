import * as monaco from 'monaco-editor'
import { create } from 'zustand'
import { releaseModel } from '../editor/modelStore'

// A small hand-rolled LSP client: bridges Monaco's provider APIs + document
// sync to a real language server running in the main process. Kept isolated in
// lsp/ so it can be replaced by monaco-languageclient later without touching UI.

// Maps a Monaco language id to the server that owns it + the LSP languageId that
// server expects. To support a new language, add an entry here and a matching
// resolver in the Rust side (services/lsp.rs). Languages Monaco validates on its own via bundled
// web workers (json/css/scss/less/html) are intentionally left out.
interface LangSpec {
  server: string
  lspId: string
}
const LANG_SPECS: Record<string, LangSpec> = {
  typescript: { server: 'typescript', lspId: 'typescript' },
  javascript: { server: 'typescript', lspId: 'javascript' },
  tsx: { server: 'typescript', lspId: 'typescriptreact' },
  jsx: { server: 'typescript', lspId: 'javascriptreact' },
  python: { server: 'pyright', lspId: 'python' },
  go: { server: 'gopls', lspId: 'go' },
  rust: { server: 'rust', lspId: 'rust' },
  c: { server: 'clangd', lspId: 'c' },
  cpp: { server: 'clangd', lspId: 'cpp' },
  shell: { server: 'bash', lspId: 'shellscript' },
  yaml: { server: 'yaml', lspId: 'yaml' },
  svelte: { server: 'svelte', lspId: 'svelte' }
}
const ALL_LANGS = Object.keys(LANG_SPECS)
// Monaco's bundled TS worker already formats/renames ts/js(x); registering an LSP
// provider for those too would conflict. The LSP owns formatting/rename for
// everything else (python/go/rust/c/cpp/shell/yaml) — where ⇧⌥F/F2 was a no-op.
const LSP_FORMAT_LANGS = ALL_LANGS.filter((l) => LANG_SPECS[l].server !== 'typescript')

// Populated at init from the main process — only servers that are installed.
let availableServers = new Set<string>()
let serversKnown = false

// What to install for a server that is missing (the Tauri build uses only
// servers already on the machine: the workspace's node_modules, then PATH).
export const LSP_INSTALL: Record<string, string> = {
  typescript: 'npm i -D typescript typescript-language-server',
  pyright: 'npm i -D pyright  (or: pip install pyright)',
  gopls: 'go install golang.org/x/tools/gopls@latest',
  rust: 'rustup component add rust-analyzer',
  clangd: 'xcode-select --install  (or: brew install llvm)',
  bash: 'npm i -g bash-language-server',
  yaml: 'npm i -g yaml-language-server',
  svelte: 'npm i -D svelte-language-server'
}

// The language server the focused editor's file would need but that is not
// installed (null when it has one, or its language has none). The editor's
// status bar shows it with what to install.
export const useLspMissing = create<{ server: string | null }>(() => ({ server: null }))
let focusedLang: string | null = null
function updateMissing(): void {
  const spec = focusedLang ? LANG_SPECS[focusedLang] : undefined
  const server = serversKnown && spec && !availableServers.has(spec.server) ? spec.server : null
  if (useLspMissing.getState().server !== server) useLspMissing.setState({ server })
}
// Keep the bundled TS/JS service available in projects without an external server.
const tsDefaults = [monaco.languages.typescript.typescriptDefaults, monaco.languages.typescript.javascriptDefaults]
const originalModes = tsDefaults.map((defaults) => defaults.modeConfiguration)
function configureTypescript(external: boolean): void {
  tsDefaults.forEach((defaults, index) => {
    const original = originalModes[index]
    defaults.setModeConfiguration(external ? {
      ...original, completionItems: false, hovers: false, definitions: false,
      signatureHelp: false, diagnostics: false
    } : original)
  })
}
function loadServers(workspaceRoot: string): Promise<void> {
  return window.api.lsp.servers(workspaceRoot).then((keys) => {
    if (root !== workspaceRoot) return
    configureTypescript(keys.includes('typescript'))
    availableServers = new Set(keys)
    serversKnown = true
    updateMissing()
  })
}

function langSpecFor(languageId: string): LangSpec | null {
  const spec = LANG_SPECS[languageId]
  return spec && availableServers.has(spec.server) ? spec : null
}
function serverKeyFor(languageId: string): string | null {
  return langSpecFor(languageId)?.server ?? null
}
// Monaco language id -> LSP languageId the server expects.
function lspLanguageId(monacoLang: string): string {
  return langSpecFor(monacoLang)?.lspId ?? monacoLang
}

let root: string | null = null
let initialized = false
const started = new Map<string, Promise<unknown>>()
const versions = new Map<string, number>()

// Main stops a server nobody has a file open on (and those of a closed
// workspace). Forget it here too, or the next file of that language would be
// sent to a server that no longer exists instead of starting one.
if (typeof window !== 'undefined') window.api?.lsp?.onStopped?.((key) => started.delete(key))

function ensureStarted(serverKey: string): Promise<unknown> {
  let p = started.get(serverKey)
  if (!p) {
    p = window.api.lsp.start(serverKey, root!).catch((error) => {
      if (started.get(serverKey) === p) started.delete(serverKey)
      throw error
    })
    started.set(serverKey, p)
  }
  return p
}

// ---- position / type conversions ------------------------------------------

interface LspPos {
  line: number
  character: number
}
interface LspRange {
  start: LspPos
  end: LspPos
}
// Definition-style requests answer with either a Location (uri/range) or a
// LocationLink (targetUri/targetRange), bare or in an array, depending on the
// server — one shape covers every caller.
interface LspLocationLike {
  uri?: string
  targetUri?: string
  range?: LspRange
  targetRange?: LspRange
}

function toLspPos(p: monaco.Position): LspPos {
  return { line: p.lineNumber - 1, character: p.column - 1 }
}
function toMonacoRange(r: LspRange): monaco.IRange {
  return {
    startLineNumber: r.start.line + 1,
    startColumn: r.start.character + 1,
    endLineNumber: r.end.line + 1,
    endColumn: r.end.character + 1
  }
}

const COMPLETION_KIND: Record<number, monaco.languages.CompletionItemKind> = {
  1: monaco.languages.CompletionItemKind.Text,
  2: monaco.languages.CompletionItemKind.Method,
  3: monaco.languages.CompletionItemKind.Function,
  4: monaco.languages.CompletionItemKind.Constructor,
  5: monaco.languages.CompletionItemKind.Field,
  6: monaco.languages.CompletionItemKind.Variable,
  7: monaco.languages.CompletionItemKind.Class,
  8: monaco.languages.CompletionItemKind.Interface,
  9: monaco.languages.CompletionItemKind.Module,
  10: monaco.languages.CompletionItemKind.Property,
  11: monaco.languages.CompletionItemKind.Unit,
  12: monaco.languages.CompletionItemKind.Value,
  13: monaco.languages.CompletionItemKind.Enum,
  14: monaco.languages.CompletionItemKind.Keyword,
  15: monaco.languages.CompletionItemKind.Snippet,
  16: monaco.languages.CompletionItemKind.Color,
  17: monaco.languages.CompletionItemKind.File,
  18: monaco.languages.CompletionItemKind.Reference,
  19: monaco.languages.CompletionItemKind.Folder,
  20: monaco.languages.CompletionItemKind.EnumMember,
  21: monaco.languages.CompletionItemKind.Constant,
  22: monaco.languages.CompletionItemKind.Struct,
  23: monaco.languages.CompletionItemKind.Event,
  24: monaco.languages.CompletionItemKind.Operator,
  25: monaco.languages.CompletionItemKind.TypeParameter
}

const MARKER_SEVERITY: Record<number, monaco.MarkerSeverity> = {
  1: monaco.MarkerSeverity.Error,
  2: monaco.MarkerSeverity.Warning,
  3: monaco.MarkerSeverity.Info,
  4: monaco.MarkerSeverity.Hint
}

function markdownFromContents(contents: unknown): string {
  if (contents == null) return ''
  if (typeof contents === 'string') return contents
  if (Array.isArray(contents)) return contents.map(markdownFromContents).join('\n\n')
  const c = contents as { kind?: string; value?: string; language?: string }
  if (c.value != null) {
    if (c.language) return '```' + c.language + '\n' + c.value + '\n```'
    return c.value
  }
  return ''
}

// ---- document synchronization ---------------------------------------------

function isManaged(model: monaco.editor.ITextModel): boolean {
  return model.uri.scheme === 'file' && serverKeyFor(model.getLanguageId()) != null
}

function didOpen(model: monaco.editor.ITextModel): void {
  if (model.uri.scheme !== 'file') return
  const serverKey = serverKeyFor(model.getLanguageId())
  if (!serverKey) return
  const uri = model.uri.toString()
  if (versions.has(uri)) return
  const openingRoot = root
  versions.set(uri, 1)
  ensureStarted(serverKey).then(() => {
    if (model.isDisposed() || root !== openingRoot) return
    window.api.lsp.notify(serverKey, 'textDocument/didOpen', {
      textDocument: {
        uri,
        languageId: lspLanguageId(model.getLanguageId()),
        version: 1,
        text: model.getValue()
      }
    })
  }).catch((error) => {
    if (root === openingRoot && !model.isDisposed()) versions.delete(uri)
    console.error('[lsp] document open failed', error)
  })
}

// didChange is debounced so a burst of keystrokes sends one full-document sync
// instead of one per character. Before any LSP request we flush the pending
// change (flushChange) so the server never answers against a stale buffer.
const changeTimers = new Map<string, ReturnType<typeof setTimeout>>()
const CHANGE_DEBOUNCE_MS = 200

function sendChange(model: monaco.editor.ITextModel): void {
  const serverKey = serverKeyFor(model.getLanguageId())
  if (!serverKey) return
  const uri = model.uri.toString()
  const version = (versions.get(uri) ?? 1) + 1
  versions.set(uri, version)
  window.api.lsp.notify(serverKey, 'textDocument/didChange', {
    textDocument: { uri, version },
    contentChanges: [{ text: model.getValue() }] // full-document sync
  })
}

function didChange(model: monaco.editor.ITextModel): void {
  const uri = model.uri.toString()
  const existing = changeTimers.get(uri)
  if (existing) clearTimeout(existing)
  changeTimers.set(
    uri,
    setTimeout(() => {
      changeTimers.delete(uri)
      sendChange(model)
    }, CHANGE_DEBOUNCE_MS)
  )
}

function flushChange(model: monaco.editor.ITextModel): void {
  const uri = model.uri.toString()
  const t = changeTimers.get(uri)
  if (t) {
    clearTimeout(t)
    changeTimers.delete(uri)
    sendChange(model)
  }
}

function didClose(model: monaco.editor.ITextModel): void {
  const serverKey = serverKeyFor(model.getLanguageId())
  if (!serverKey) return
  const uri = model.uri.toString()
  const pending = changeTimers.get(uri)
  if (pending) {
    clearTimeout(pending)
    changeTimers.delete(uri)
  }
  versions.delete(uri)
  window.api.lsp.notify(serverKey, 'textDocument/didClose', { textDocument: { uri } })
}

async function prepareDocument(model: monaco.editor.ITextModel, serverKey: string): Promise<void> {
  didOpen(model)
  await ensureStarted(serverKey)
  flushChange(model)
}

// ---- provider registration -------------------------------------------------

function registerProviders(): void {
  monaco.languages.registerCompletionItemProvider(ALL_LANGS, {
    triggerCharacters: ['.', '"', "'", '/', '@', '<', ' '],
    async provideCompletionItems(model, position) {
      const serverKey = serverKeyFor(model.getLanguageId())
      if (!serverKey) return { suggestions: [] }
      await prepareDocument(model, serverKey)
      const res = (await window.api.lsp.request(serverKey, 'textDocument/completion', {
        textDocument: { uri: model.uri.toString() },
        position: toLspPos(position)
      })) as { items?: unknown[] } | unknown[] | null
      const items = (Array.isArray(res) ? res : res?.items) ?? []
      const word = model.getWordUntilPosition(position)
      const defaultRange = {
        startLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endLineNumber: position.lineNumber,
        endColumn: word.endColumn
      }
      const suggestions = (items as Array<Record<string, unknown>>).map((it) => {
        const textEdit = it.textEdit as { range?: LspRange; newText?: string } | undefined
        const isSnippet = it.insertTextFormat === 2
        return {
          label: it.label as string,
          kind: COMPLETION_KIND[(it.kind as number) ?? 1] ?? monaco.languages.CompletionItemKind.Text,
          insertText: (textEdit?.newText ?? (it.insertText as string) ?? (it.label as string)) as string,
          insertTextRules: isSnippet
            ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet
            : undefined,
          range: textEdit?.range ? toMonacoRange(textEdit.range) : defaultRange,
          detail: it.detail as string | undefined,
          documentation: it.documentation
            ? { value: markdownFromContents(it.documentation) }
            : undefined,
          sortText: it.sortText as string | undefined,
          filterText: it.filterText as string | undefined
        } as monaco.languages.CompletionItem
      })
      return { suggestions }
    }
  })

  monaco.languages.registerHoverProvider(ALL_LANGS, {
    async provideHover(model, position) {
      const serverKey = serverKeyFor(model.getLanguageId())
      if (!serverKey) return null
      await prepareDocument(model, serverKey)
      const res = (await window.api.lsp.request(serverKey, 'textDocument/hover', {
        textDocument: { uri: model.uri.toString() },
        position: toLspPos(position)
      })) as { contents?: unknown; range?: LspRange } | null
      if (!res || !res.contents) return null
      const value = markdownFromContents(res.contents)
      if (!value) return null
      return {
        contents: [{ value }],
        range: res.range ? toMonacoRange(res.range) : undefined
      }
    }
  })

  monaco.languages.registerDefinitionProvider(ALL_LANGS, {
    async provideDefinition(model, position) {
      const serverKey = serverKeyFor(model.getLanguageId())
      if (!serverKey) return null
      await prepareDocument(model, serverKey)
      const res = (await window.api.lsp.request(serverKey, 'textDocument/definition', {
        textDocument: { uri: model.uri.toString() },
        position: toLspPos(position)
      })) as LspLocationLike | LspLocationLike[] | null
      if (!res) return null
      const arr = Array.isArray(res) ? res : [res]
      return arr
        .map((loc) => {
          const uri = loc.uri ?? loc.targetUri
          const range = loc.range ?? loc.targetRange
          if (!uri || !range) return null
          return { uri: monaco.Uri.parse(uri), range: toMonacoRange(range) }
        })
        .filter(Boolean) as monaco.languages.Definition
    }
  })

  // Find All References (Shift+F12 / right-click). Without this provider monaco
  // shows "No references found" no matter what — the LSP is never queried.
  monaco.languages.registerReferenceProvider(ALL_LANGS, {
    async provideReferences(model, position, context) {
      const serverKey = serverKeyFor(model.getLanguageId())
      if (!serverKey) return null
      await prepareDocument(model, serverKey)
      const res = (await window.api.lsp.request(serverKey, 'textDocument/references', {
        textDocument: { uri: model.uri.toString() },
        position: toLspPos(position),
        context: { includeDeclaration: context.includeDeclaration }
      })) as Array<{ uri: string; range: LspRange }> | null
      if (!res) return []
      return res
        .map((loc) =>
          loc?.uri && loc?.range
            ? { uri: monaco.Uri.parse(loc.uri), range: toMonacoRange(loc.range) }
            : null
        )
        .filter(Boolean) as monaco.languages.Location[]
    }
  })

  // Go to Implementation (⌘F12).
  monaco.languages.registerImplementationProvider(ALL_LANGS, {
    async provideImplementation(model, position) {
      const serverKey = serverKeyFor(model.getLanguageId())
      if (!serverKey) return null
      await prepareDocument(model, serverKey)
      const res = (await window.api.lsp.request(serverKey, 'textDocument/implementation', {
        textDocument: { uri: model.uri.toString() },
        position: toLspPos(position)
      })) as LspLocationLike | LspLocationLike[] | null
      if (!res) return null
      const arr = Array.isArray(res) ? res : [res]
      return arr
        .map((loc) => {
          const uri = loc.uri ?? loc.targetUri
          const range = loc.range ?? loc.targetRange
          return uri && range ? { uri: monaco.Uri.parse(uri), range: toMonacoRange(range) } : null
        })
        .filter(Boolean) as monaco.languages.Definition
    }
  })

  // Go to Type Definition.
  monaco.languages.registerTypeDefinitionProvider(ALL_LANGS, {
    async provideTypeDefinition(model, position) {
      const serverKey = serverKeyFor(model.getLanguageId())
      if (!serverKey) return null
      await prepareDocument(model, serverKey)
      const res = (await window.api.lsp.request(serverKey, 'textDocument/typeDefinition', {
        textDocument: { uri: model.uri.toString() },
        position: toLspPos(position)
      })) as LspLocationLike | LspLocationLike[] | null
      if (!res) return null
      const arr = Array.isArray(res) ? res : [res]
      return arr
        .map((loc) => {
          const uri = loc.uri ?? loc.targetUri
          const range = loc.range ?? loc.targetRange
          return uri && range ? { uri: monaco.Uri.parse(uri), range: toMonacoRange(range) } : null
        })
        .filter(Boolean) as monaco.languages.Definition
    }
  })

  monaco.languages.registerSignatureHelpProvider(ALL_LANGS, {
    signatureHelpTriggerCharacters: ['(', ','],
    async provideSignatureHelp(model, position) {
      const serverKey = serverKeyFor(model.getLanguageId())
      if (!serverKey) return null
      await prepareDocument(model, serverKey)
      const res = (await window.api.lsp.request(serverKey, 'textDocument/signatureHelp', {
        textDocument: { uri: model.uri.toString() },
        position: toLspPos(position)
      })) as {
        signatures?: Array<{ label: string; documentation?: unknown; parameters?: unknown[] }>
        activeSignature?: number
        activeParameter?: number
      } | null
      if (!res || !res.signatures || res.signatures.length === 0) return null
      return {
        value: {
          signatures: res.signatures.map((s) => ({
            label: s.label,
            documentation: s.documentation ? { value: markdownFromContents(s.documentation) } : undefined,
            parameters: (s.parameters ?? []).map((p) => {
              const param = p as { label: string | [number, number]; documentation?: unknown }
              return {
                label: param.label,
                documentation: param.documentation
                  ? { value: markdownFromContents(param.documentation) }
                  : undefined
              }
            })
          })),
          activeSignature: res.activeSignature ?? 0,
          activeParameter: res.activeParameter ?? 0
        },
        dispose: () => {}
      }
    }
  })

  // Document formatting (⇧⌥F). LSP-owned languages only — Monaco formats ts/js
  // itself. A server that doesn't format (e.g. pyright) just returns null.
  monaco.languages.registerDocumentFormattingEditProvider(LSP_FORMAT_LANGS, {
    async provideDocumentFormattingEdits(model, options) {
      const serverKey = serverKeyFor(model.getLanguageId())
      if (!serverKey) return null
      await prepareDocument(model, serverKey)
      const res = (await window.api.lsp.request(serverKey, 'textDocument/formatting', {
        textDocument: { uri: model.uri.toString() },
        options: { tabSize: options.tabSize, insertSpaces: options.insertSpaces }
      })) as Array<{ range: LspRange; newText: string }> | null
      if (!res) return null
      return res.map((e) => ({ range: toMonacoRange(e.range), text: e.newText }))
    }
  })

  // Rename symbol (F2). LSP-owned languages only.
  monaco.languages.registerRenameProvider(LSP_FORMAT_LANGS, {
    async provideRenameEdits(model, position, newName) {
      const serverKey = serverKeyFor(model.getLanguageId())
      if (!serverKey) return { edits: [] }
      await prepareDocument(model, serverKey)
      const res = (await window.api.lsp.request(serverKey, 'textDocument/rename', {
        textDocument: { uri: model.uri.toString() },
        position: toLspPos(position),
        newName
      })) as {
        changes?: Record<string, Array<{ range: LspRange; newText: string }>>
        documentChanges?: Array<{
          textDocument: { uri: string }
          edits: Array<{ range: LspRange; newText: string }>
        }>
      } | null
      const edits: monaco.languages.IWorkspaceTextEdit[] = []
      const add = (uri: string, es: Array<{ range: LspRange; newText: string }>): void => {
        for (const e of es)
          edits.push({
            resource: monaco.Uri.parse(uri),
            versionId: undefined,
            textEdit: { range: toMonacoRange(e.range), text: e.newText }
          })
      }
      if (res?.changes) for (const [uri, es] of Object.entries(res.changes)) add(uri, es)
      if (res?.documentChanges) for (const dc of res.documentChanges) add(dc.textDocument.uri, dc.edits)
      return { edits }
    }
  })
}

// ---- diagnostics -----------------------------------------------------------

function wireDiagnostics(): void {
  window.api.lsp.onNotify(({ method, params }) => {
    if (method !== 'textDocument/publishDiagnostics') return
    const p = params as {
      uri: string
      diagnostics: Array<{ range: LspRange; message: string; severity?: number; source?: string }>
    }
    const target = monaco.editor.getModels().find((m) => m.uri.toString() === p.uri)
    if (!target) return
    monaco.editor.setModelMarkers(
      target,
      'lsp',
      p.diagnostics.map((d) => ({
        message: d.message,
        severity: MARKER_SEVERITY[d.severity ?? 1] ?? monaco.MarkerSeverity.Error,
        source: d.source,
        ...toMonacoRange(d.range)
      }))
    )
  })
}

// ---- public entry ----------------------------------------------------------

// A tab was closed → dispose its model (which triggers didClose), but only when
// no other workspace still has the same file open. Monaco models are global by
// URI, so the same folder opened as a second workspace shares one model;
// disposing it on one workspace's tab close would blank the other's editor.
export function closeDocument(path: string): void {
  releaseModel(path)
}

const changeWired = new WeakSet<monaco.editor.ITextModel>()

// Open a model with its owning server + keep it synced. Safe to call repeatedly.
function manage(model: monaco.editor.ITextModel): void {
  if (!isManaged(model)) return
  didOpen(model)
  if (!changeWired.has(model)) {
    changeWired.add(model)
    model.onDidChangeContent(() => {
      if (isManaged(model)) didChange(model)
    })
  }
}

export function ensureLspInitialized(workspaceRoot: string): void {
  // Active workspace changed (root switch). Servers are single-root — the main
  // process kills+respawns a server when asked to start it against a new root —
  // but the renderer cached each start per serverKey, so without this the new
  // workspace would keep being served against the OLD root. Drop the start/version
  // caches and re-open the current models so the next request re-roots the server.
  if (initialized && root && root !== workspaceRoot) {
    root = workspaceRoot
    started.clear()
    versions.clear()
    availableServers.clear()
    serversKnown = false
    for (const timer of changeTimers.values()) clearTimeout(timer)
    changeTimers.clear()
    // Which servers exist can depend on the workspace (its node_modules).
    void loadServers(workspaceRoot)
      .then(() => monaco.editor.getModels().forEach((m) => manage(m)))
      .catch(() => {})
    return
  }
  root = workspaceRoot
  if (initialized) return
  initialized = true

  registerProviders()
  wireDiagnostics()

  // Providers/sync listeners are registered immediately, but which languages are
  // actually served depends on installed servers — fetch that, then open models.
  monaco.editor.onDidCreateModel((m) => manage(m))
  monaco.editor.onWillDisposeModel((m) => {
    if (isManaged(m)) didClose(m)
  })

  // The focused editor's language, for the missing-server hint.
  // The editor that called us was created first, so take the ones that exist too.
  const watchEditor = (ed: monaco.editor.ICodeEditor): void => {
    const upd = (): void => {
      focusedLang = ed.getModel()?.getLanguageId() ?? null
      updateMissing()
    }
    ed.onDidFocusEditorText(upd)
    ed.onDidChangeModel(upd)
    ed.onDidChangeModelLanguage(upd)
    if (ed.getModel()) upd()
  }
  monaco.editor.getEditors().forEach(watchEditor)
  monaco.editor.onDidCreateEditor(watchEditor)

  loadServers(workspaceRoot)
    .then(() => {
      // Retroactively open any models created before availability was known.
      monaco.editor.getModels().forEach((m) => manage(m))
    })
    .catch(() => {
      // No servers reachable — Monaco's built-in workers still validate json/css/html.
    })
}

// Dev-only introspection: what the client believes about servers and models.
export function lspDebug(): unknown {
  return {
    root,
    initialized,
    availableServers: [...availableServers],
    started: [...started.keys()],
    models: monaco.editor.getModels().map((m) => ({
      uri: m.uri.toString(),
      lang: m.getLanguageId(),
      spec: LANG_SPECS[m.getLanguageId()] ?? null,
      serverKey: serverKeyFor(m.getLanguageId()),
      managed: isManaged(m)
    }))
  }
}
