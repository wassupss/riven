import { expect, it } from 'vitest'
import { assistantContext, assistantKey } from './personalAssistant'

it('resumes only the selected assistant, never an ordinary conversation', () => {
  const panes = { 'chat-normal': {}, 'chat-assistant-claude-a': {}, 'chat-assistant-codex-b': {} }
  expect(assistantKey(panes, 'claude')).toBe('chat-assistant-claude-a')
  expect(assistantKey(panes, 'codex')).toBe('chat-assistant-codex-b')
  expect(assistantKey(undefined, 'codex')).toBeUndefined()
  expect(assistantKey({ 'chat-normal': {} }, 'claude')).toBeUndefined()
})

it('keeps the editor path relative to its own workspace and includes only supplied preferences', () => {
  const text = assistantContext('/work/app', '/work/app/src/index.ts', 'Editor', '  한국어로 답변  ')
  expect(text).toContain('"editorFile":"src/index.ts"')
  expect(text).toContain('Personal preferences: 한국어로 답변')
  const other = assistantContext('/work/app', '/work/app-other/secret.md', undefined, '')
  expect(other).not.toContain('secret.md')
  expect(other).not.toContain('Personal preferences')
})
