import { expect, it, vi } from 'vitest'
import { editor, languages } from 'monaco-editor'
import { editorLanguage, initHighlighting } from './highlight'

vi.mock('../state/themes', () => ({ onShikiTheme: vi.fn() }))
vi.mock('../lib/editorSeeThrough', () => ({ onSeeThroughChange: vi.fn(), seeThroughActive: () => false }))
vi.mock('monaco-editor', () => {
  const ids: { id: string }[] = []
  return {
    languages: {
      getLanguages: () => ids,
      register: vi.fn((lang) => ids.push(lang)),
      setLanguageConfiguration: vi.fn(),
      setTokensProvider: vi.fn(() => ({ dispose: vi.fn() }))
    },
    editor: {
      defineTheme: vi.fn(),
      setTheme: vi.fn(),
      create: vi.fn(),
      getModels: vi.fn(() => [{ getLanguageId: () => 'terraform' }]),
      onDidCreateModel: vi.fn(),
      onWillDisposeModel: vi.fn(),
      onDidChangeModelLanguage: vi.fn()
    }
  }
})

it('installs real Shiki providers once per open language, including existing models', async () => {
  const tokens = vi.mocked(languages.setTokensProvider)
  await initHighlighting()
  await vi.waitFor(() => expect(tokens.mock.calls.map(([id]) => id)).toEqual(['terraform']))
  const provider = tokens.mock.calls[0][1] as languages.TokensProvider
  const result = provider.tokenize('variable "name" { default = 42 }', provider.getInitialState())
  expect(new Set(result.tokens.map((token) => token.scopes)).size).toBeGreaterThan(1)
  expect(editor.getModels).toHaveBeenCalledTimes(1)
  expect(languages.getLanguages().some(({ id }) => id === 'astro')).toBe(false)
  const create = vi.mocked(editor.onDidCreateModel).mock.calls[0][0]
  for (const file of ['A.astro', 'B.astro']) {
    const id = editorLanguage(file, '')
    create({ getLanguageId: () => id } as editor.ITextModel)
  }
  expect(languages.getLanguages().filter(({ id }) => id === 'astro')).toHaveLength(1)
  await vi.waitFor(() => expect(tokens.mock.calls.map(([id]) => id)).toEqual(['terraform', 'astro']))

  vi.useFakeTimers()
  try {
    const close = vi.mocked(editor.onWillDisposeModel).mock.calls[0][0]
    vi.mocked(editor.getModels).mockReturnValue([])
    const model = { getLanguageId: () => 'terraform' } as editor.ITextModel
    for (let i = 0; i < 12; i++) {
      close(model)
      const count = tokens.mock.calls.length
      const last = tokens.mock.results[count - 1].value
      await vi.advanceTimersByTimeAsync(60_000)
      await vi.waitFor(() => expect(last.dispose).toHaveBeenCalledTimes(1))
      create(model)
      await vi.waitFor(() => expect(tokens.mock.calls).toHaveLength(count + 1))
      const current = tokens.mock.calls[count][1] as languages.TokensProvider
      expect(current.tokenize('variable "name" {}', current.getInitialState()).tokens.length).toBeGreaterThan(1)
    }
    expect(editor.onDidCreateModel).toHaveBeenCalledTimes(1)
    expect(editor.onWillDisposeModel).toHaveBeenCalledTimes(1)
  } finally {
    vi.useRealTimers()
  }
})
