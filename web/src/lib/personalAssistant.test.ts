import { expect, it } from 'vitest'
import { globalContext, floatStatus } from './personalAssistant'

it('sends local time and explicit preferences without the active project', () => {
  const now = new Date('2026-12-24T11:22:00Z')
  expect(globalContext('', now)).toBe('Local time: ' + now.toString())
  expect(globalContext('  한국어로 답변  ', now)).toContain('Personal preferences: 한국어로 답변')
})

it('shows only Float activity, prioritising questions across workspaces', () => {
  const normal = { 'chat-normal': { attention: 'needs_input' } }
  const done = { ...normal, 'chat-assistant-claude-a': { done: true } }
  const busy = { 'chat-assistant-codex-b': { busy: true }, ...done }
  expect(floatStatus(normal)).toBe('idle')
  expect(floatStatus(done)).toBe('done')
  expect(floatStatus(busy)).toBe('busy')
  expect(floatStatus({ ...busy, 'chat-assistant-claude-c': { attention: 'needs_input' } })).toBe('attn')
})
