import { History, MessageSquare, RotateCcw, SquareTerminal } from 'lucide-react'
import { Select } from '@/components/ui/Controls'
import { ModelSelect } from '../../../components/ModelOptions'
import { useT } from '../../../i18n'
import { prettyModelId } from '../../../lib/models'
import { MODES, modeValue, type CliState } from '../../../lib/cliChat'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'

// The CLI chat's bar: state, the conversation, model and permission mode,
// the session list and the terminal view. Background work is the strip
// above the composer.
//
// Model and mode are flags of the CLI process: a change restarts it with
// --resume at the end of the turn (services/clichat/life.rs). /model is never
// typed, because the CLI saves that as the person's global default.

export const MODE_KEY: Record<string, string> = {
  default: 'chat.mode.ask',
  acceptEdits: 'chat.mode.acceptEdits',
  plan: 'chat.mode.plan',
  auto: 'clichat.mode.auto',
  bypassPermissions: 'clichat.mode.codexFull'
}

/**
 * Codex's modes, as the sandbox + approval policy services/clichat/codex.rs
 * maps them to: workspace-write asking on request, read-only, full access.
 */
export const CODEX_MODES = ['acceptEdits', 'plan', 'bypassPermissions'] as const

export default function Header({
  state,
  title,
  onRestart
}: {
  state: CliState
  title: string | null
  onRestart: () => void
}): JSX.Element | null {
  const t = useT()
  const showId = !title && !!state.sessionId
  // The bar only exists when it has something to say; the history and terminal
  // buttons live in the composer beside the mode and model.
  if (!showId && !state.restartPending && !state.dead) return null
  return (
    <div className="cli-chat-bar">
      {/* The session's title is the pane's tab title; repeating it here doubled the
          same words in one panel. The short id stands in only while there is no title. */}
      {showId && <span className="cli-chat-session">{state.sessionId!.slice(0, 8)}</span>}
      {state.restartPending && <Badge variant="warning">{t('clichat.restartPending')}</Badge>}
      <span className="cli-chat-spacer" />
      {state.dead && (
        <Button size="sm" onClick={onRestart}>
          <RotateCcw size={13} /> {t('clichat.restart')}
        </Button>
      )}
    </div>
  )
}

/**
 * Mode and model of the CLI, as two quiet selects that sit in the composer, the way
 * a chat's model picker does. They are flags of the CLI process (see the note above).
 */
export function CliControls({
  cli = 'claude',
  state,
  usedModel,
  model,
  mode,
  configDir,
  root,
  sessionsOpen,
  onSessions,
  onTerminal,
  onMode,
  onModel
}: {
  /** The folder this chat runs in (its root), shown beside the pickers. */
  root?: { name: string; path: string } | null
  cli?: 'claude' | 'codex'
  state: CliState
  /** The model the last reply came from, per the transcript. */
  usedModel: string | null
  /** What the pane asked for ('default' = the account's). */
  model: string
  mode: string
  configDir?: string
  onModel: (m: string) => void
  onMode: (m: string) => void
  sessionsOpen: boolean
  onSessions: () => void
  onTerminal: () => void
}): JSX.Element {
  const t = useT()
  const codex = cli === 'codex'
  const shownMode = codex ? mode : modeValue(state.mode ?? mode)
  const base: readonly string[] = codex ? CODEX_MODES : MODES
  const modes: string[] = base.includes(shownMode) ? [...base] : [...base, shownMode]
  return (
    <div className="cli-chat-controls">
      {/* The folder this chat runs in: its root, fixed when the CLI started. */}
      {root && (
        <span className="cli-chat-root" title={root.path}>
          {root.name}
        </span>
      )}
    <div className="cli-chat-group">
      <Select
        className="chat-chip"
        value={shownMode}
        disabled={state.dead}
        title={t('clichat.modeTitle')}
        onChange={(e) => onMode(e.target.value)}
      >
        {modes.map((m) => (
          <option key={m} value={m}>
            {MODE_KEY[m] ? t(MODE_KEY[m]) : m}
          </option>
        ))}
      </Select>
      <ModelSelect cli={cli} configDir={configDir} current={model} className="chat-chip"
        value={model}
        disabled={state.dead}
        title={usedModel ? t('clichat.modelUsed', { model: prettyModelId(usedModel) }) : t('chat.modelTitle')}
        onChange={(e) => onModel(e.target.value)} />
      </div>
      {/* Claude Code's projects, or Codex's rollouts for this folder. */}
      <Button
        size="sm"
        className="cli-chat-iconbtn"
        variant={sessionsOpen ? 'primary' : 'default'}
        onClick={onSessions}
        title={t('chat.resumeTitle')}
        aria-label={t('chat.resumeTitle')}
      >
        <History size={13} />
      </Button>
      {!state.dead && (
        <Button
          size="sm"
          className="cli-chat-iconbtn"
          onClick={onTerminal}
          disabled={state.parked}
          title={state.terminal ? t('clichat.showChat') : t('clichat.showTerminal')}
          aria-label={state.terminal ? t('clichat.showChat') : t('clichat.showTerminal')}
        >
          {state.terminal ? <MessageSquare size={13} /> : <SquareTerminal size={13} />}
        </Button>
      )}
    </div>
  )
}
