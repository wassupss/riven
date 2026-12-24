import { expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { initialModel } from '../../../lib/cliChat'
import { CliControls } from './Header'

const noop = () => {}
const runtime = { model: 'gpt-6.3-astra', effort: 'medium', sandbox: 'workspace-write', approval: 'on-request' }
function controls(restartPending = false) {
  return renderToStaticMarkup(
    <CliControls cli="codex" mode="cliDefault" model="default" usedModel={null} liveModel={null}
      state={{ ...initialModel().state, codexSettings: runtime, restartPending }}
      sessionsOpen={false} onSessions={noop} onTerminal={noop} onRestart={noop} onModel={noop} onMode={noop} />
  )
}

it('shows resolved Codex settings without waiting for a usage record', () => {
  const html = controls()
  expect(html).toContain('>GPT-6.3-Astra · medium<')
  expect(html).toContain('workspace-write · on-request')
  expect(html).not.toContain('>default<')
})

it('does not show the old model while restarting with a new selection', () => {
  expect(controls(true)).not.toContain('GPT-6.3-Astra')
})
