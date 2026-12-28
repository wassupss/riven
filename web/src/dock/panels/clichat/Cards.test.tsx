import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { PermissionCard, QuestionCard } from './Cards'
import { AgentLine } from './AgentLine'
import { t } from '../../../i18n'

// The permission request keeps its three answers; the subagent row shows its
// status and last tool.
describe('PermissionCard', () => {
  const html = renderToStaticMarkup(
    <PermissionCard chatKey="k" p={{ id: 'p1', tool: 'Bash', input: { command: 'ls' } } as never} onTerminal={() => {}} />
  )

  it('offers allow, deny and terminal as buttons', () => {
    const buttons = html.match(/<button/g) ?? []
    expect(buttons.length).toBe(3)
    expect(html).toMatch(/cli-response-scroll[^>]*>.*<pre[^>]*>ls<\/pre><\/div><div[^>]*><button/)
  })

  it('marks the request as waiting for approval', () => {
    expect(html).toContain('data-state="requested"')
    expect(html).toContain('var(--warning)')
  })
})

describe('AgentLine', () => {
  const base = { agentId: 'a', toolId: 't', description: 'scan', agentType: 'Explore', tools: 4, lastText: null, steps: [] }

  it('shows a running subagent with its last tool and the badge', () => {
    const html = renderToStaticMarkup(<AgentLine a={{ ...base, lastTool: 'Grep', done: false }} />)
    expect(html).toContain('Explore')
    expect(html).toContain('Grep')
    expect(html).toContain(t('clichat.agent.running'))
  })

  it('shows a finished subagent without its last tool', () => {
    const html = renderToStaticMarkup(<AgentLine a={{ ...base, lastTool: 'Grep', done: true }} />)
    expect(html).toContain(t('clichat.agent.done'))
    expect(html).not.toContain('>Grep<')
    expect(html).toContain('class="cli-chat-agent done"')
  })
})

describe('QuestionCard', () => {
  const q = {
    id: 'q',
    tool: 'AskUserQuestion',
    input: { questions: [{ question: 'Pick tools', multiSelect: true, options: [{ label: 'Build' }, { label: 'Test' }] }] }
  }
  it('exposes keyboard targets, a custom answer and a disabled submit until answered', () => {
    const html = renderToStaticMarkup(<QuestionCard chatKey="k" q={q} onTerminal={() => {}} />)
    expect(html.match(/role="checkbox"/g)).toHaveLength(2)
    expect(html.match(/data-choice=/g)).toHaveLength(2)
    expect(html).not.toMatch(/<input[^>]*(data-choice|autofocus)/i)
    expect(html).toContain('data-response="true"')
    // The custom field and footer stay outside the scrolling list.
    expect(html).toMatch(/cli-ask-body[^>]*>.*<\/button><\/div><\/div><label[^>]*cli-ask-other/)
    expect(html).toMatch(/<\/label><div class="cli-ask-foot">/)
    expect(html).toMatch(/<button[^>]*disabled/)
  })
})

it('keeps the current agent step visible only once and puts the response after the history', () => {
  const html = renderToStaticMarkup(<AgentLine a={{
    agentId: 'a', toolId: 't', description: 'scan', agentType: 'Explore', tools: 2, lastText: 'summary',
    steps: ['Read', 'Grep'], lastTool: 'Grep', done: false
  }} />)
  expect(html.match(/>Grep</g)).toHaveLength(1)
  expect(html.indexOf('>Read<')).toBeLessThan(html.indexOf('>summary<'))
})
