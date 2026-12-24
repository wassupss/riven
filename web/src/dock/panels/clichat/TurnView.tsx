import { memo, useEffect, useState, type ReactNode } from 'react'
import { Ban, CheckCircle2, ChevronDown, Clock, FileText, Forward, ImageOff, Wrench, XCircle } from 'lucide-react'
import { StatusIcon } from '@/components/ui/status-icon'
import Markdown from '../../../components/Markdown'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Badge } from '@/components/ui/badge'
import { Reasoning, ReasoningContent, ReasoningTrigger } from '@/components/ui/reasoning'
import { viewImage } from '../../../components/ImageLightbox'
import { useT } from '../../../i18n'
import { wakeTitles } from '../../../lib/wake'
import { toolOutcome, type ToolOutcome } from '../../../lib/toolOutcome'
import { wakeNotices } from '../../../state/cliChats'
import { ChatCode, CopyBtn } from '../chatkit/Code'
import {
  currentTool,
  foldTools,
  toolLabel,
  toolTally,
  recordOf,
  tokens,
  toolCode,
  toolSummary,
  userParts,
  type AgentProgress,
  type Block,
  type Turn
} from '../../../lib/cliChat'
import { CliNote } from './Note'
import { Answers } from './Answers'
import { AgentLine } from './AgentLine'

// The badge's label for each way a tool call can end.
const TOOL_LABEL: Record<ToolOutcome, string> = {
  running: 'clichat.tool.running',
  done: 'clichat.tool.done',
  error: 'clichat.tool.error',
  cancelled: 'clichat.tool.cancelled',
  denied: 'clichat.tool.denied'
}

// One turn of a CLI chat: the person's message (text, file chips, image
// thumbnails) and everything the agent did for it.

// Codex record ids repeat across sessions. Keep bytes only in the mounted
// bubble, and never cache a failed read or share it with another conversation.
function Thumb({ chatKey, uuid, index, preview }: {
  chatKey: string
  uuid: string
  index: number
  preview?: string
}): JSX.Element {
  const t = useT()
  const [src, setSrc] = useState<string | null | undefined>(preview)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    if (preview) return
    let live = true
    void window.api.cliChat.image(chatKey, uuid, index).catch(() => null).then((url) => {
      if (live) setSrc(url || null)
    })
    return () => { live = false }
  }, [chatKey, uuid, index, preview, attempt])
  if (src === undefined) return <span className="cli-chat-thumb empty" aria-busy="true" />
  const name = `${t('chat.image')} ${index + 1}`
  if (!src) return (
    <button type="button" className="cli-chat-thumb empty" onClick={() => {
      setSrc(preview)
      if (!preview) retry((n) => n + 1)
    }}>
      <ImageOff size={14} />{t('clichat.retryImage')}
    </button>
  )
  return (
    <button type="button" className="cli-chat-thumb" aria-label={name}
      onClick={(e) => viewImage({ src, name, doc: e.currentTarget.ownerDocument })}>
      <img src={src} alt={name} onError={() => setSrc(null)} />
    </button>
  )
}

// A message nobody typed: the answer of work this pane handed off in the
// background, brought back (returnToCaller). Drawn as what happened, the way
// the chat pane opens that turn, not as a bubble of the person's.
function WakeNotices({ notices }: { notices: string[] }): JSX.Element {
  const t = useT()
  return (
    <div className="chat-turn assistant">
      {notices.map((what, i) => (
        <div key={i} className="chat-notice info">
          <Forward size={12} />
          <span className="chat-notice-text">{t('chat.delegationDone', { what })}</span>
        </div>
      ))}
    </div>
  )
}

function UserBubble({ chatKey, user }: { chatKey: string; user: NonNullable<Turn['user']> }): JSX.Element {
  const woke = user.command ? null : (wakeNotices(user.text) ?? wakeTitles(user.text))
  if (woke) return <WakeNotices notices={woke} />
  const parts = user.command ? [{ kind: 'text' as const, text: user.text }] : userParts(user.text)
  return (
    <div className="chat-turn user">
      <div className={`chat-user-bubble${user.command ? ' cli-chat-command' : ''}`}>
        {user.images > 0 && (
          <div className="cli-chat-thumbs">
            {Array.from({ length: user.images }, (_, i) => (
              <Thumb key={i} chatKey={chatKey} uuid={recordOf(user.key)} index={i} preview={user.previews?.[i]} />
            ))}
          </div>
        )}
        {parts.map((p, i) =>
          p.kind === 'text' ? (
            <span key={i}>{p.text}</span>
          ) : (
            <span key={i} className="cli-chat-file" title={p.path}>
              <FileText size={11} />
              {p.name}
            </span>
          )
        )}
      </div>
    </div>
  )
}

const ToolRowView = memo(function ToolRowView({
  block,
  agent
}: {
  block: Extract<Block, { kind: 'tool' }>
  agent?: AgentProgress
}): JSX.Element {
  const { tool } = block
  const summary = toolSummary(tool.name, tool.input)
  // A background agent's call returns at once; it is running until its
  // own files say it finished.
  const running = !tool.result || (agent != null && !agent.done)
  const state = toolOutcome(running, tool.result)
  const code = toolCode(tool.name, tool.input)
  const isAgent = tool.name === 'Agent' || tool.name === 'Task'
  const t = useT()
  const lines = tool.result ? (tool.result.text ? tool.result.text.split('\n').length : 0) : 0
  // A background launch returns a receipt (id and instructions for the CLI), not
  // the agent's answer; the steps below are what the person wants to see.
  const receipt = isAgent && !!tool.result && /^Async agent launched/.test(tool.result.text.trim())
  return (
    // data-agent-id: the running-agents strip scrolls to it.
    <Collapsible className={`cli-chat-tool ${state}`} data-agent-id={isAgent ? tool.toolId : undefined}>
      <CollapsibleTrigger className="cli-chat-tool-trigger">
        <Wrench size={13} className="cli-chat-tool-icon" aria-hidden />
        <span className="cli-chat-tool-name" title={tool.name}>{toolLabel(tool.name)}</span>
        {summary && <span className="cli-chat-tool-arg">{summary}</span>}
        <Badge variant="default" className={`cli-chat-tool-badge ${state}`}>
          {state === 'running' ? <Clock size={11} /> : state === 'error' ? <XCircle size={11} /> : state === 'cancelled' || state === 'denied' ? <Ban size={11} /> : <CheckCircle2 size={11} />}
          {t(TOOL_LABEL[state])}
        </Badge>
        {lines > 0 && <span className="cli-chat-tool-lines">{t('clichat.toolLines', { n: lines })}</span>}
        <ChevronDown size={13} className="cli-chat-chev" aria-hidden />
      </CollapsibleTrigger>
      <CollapsibleContent>
        {agent && <AgentLine a={agent} />}
        {agent && (agent.steps ?? []).length > 0 && (
          <ol className="cli-chat-agent-steps">
            {(agent.steps ?? []).map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
        )}
        {code && <ChatCode code={code.code} diff={code.diff} path={code.path} />}
        {tool.result && !receipt && <pre className="cli-chat-tool-result">{tool.result.text || ' '}</pre>}
      </CollapsibleContent>
    </Collapsible>
  )
})

// A run of tool calls as one row. While the turn works through it, the row
// shows the call in hand; done, what the run was made of. Open, it is the
// calls themselves, as rows.
const ToolFold = memo(function ToolFold({
  tools,
  live
}: {
  tools: Extract<Block, { kind: 'tool' }>[]
  /** The turn is still running and this run is where it is. */
  live: boolean
}): JSX.Element {
  const t = useT()
  const failed = tools.filter((b) => b.tool.result?.isError).length
  const cur = currentTool(tools, live)
  const running = !!cur && !cur.tool.result
  const arg = cur ? toolSummary(cur.tool.name, cur.tool.input) : ''
  return (
    <Collapsible className={`cli-chat-tool cli-chat-toolfold${running ? ' running' : ''}`}>
      <CollapsibleTrigger className="cli-chat-tool-trigger" title={t('clichat.toolFold', { n: tools.length })}>
        {cur ? (
          <StatusIcon kind="busy" size={13} className="cli-chat-tool-icon" />
        ) : failed > 0 ? (
          <XCircle size={13} className="cli-chat-tool-icon cli-chat-toolfold-bad" aria-hidden />
        ) : (
          <CheckCircle2 size={13} className="cli-chat-tool-icon" aria-hidden />
        )}
        {cur ? (
          // In hand: the call itself, and how far into the run it is.
          <>
            <span className="cli-chat-tool-name chat-shimmer-text">{toolLabel(cur.tool.name)}</span>
            <span className="cli-chat-tool-arg cli-chat-toolfold-fill">{arg}</span>
            <span className="cli-chat-toolfold-n">{tools.length}</span>
          </>
        ) : (
          // Done: what it was made of, a chip for each kind of call.
          <span className="cli-chat-toolfold-chips cli-chat-toolfold-fill">
            {toolTally(tools).map(([name, n]) => (
              <span key={name} className="cli-chat-toolfold-chip">
                {name}
                {n > 1 && <b>{n}</b>}
              </span>
            ))}
          </span>
        )}
        {failed > 0 && (
          <Badge variant="default" className="cli-chat-tool-badge error">
            {t('clichat.toolFoldFailed', { n: failed })}
          </Badge>
        )}
        <ChevronDown size={13} className="cli-chat-chev" aria-hidden />
      </CollapsibleTrigger>
      <CollapsibleContent className="cli-chat-toolfold-body">
        {tools.map((b) => (
          <ToolRowView key={b.tool.key} block={b} />
        ))}
      </CollapsibleContent>
    </Collapsible>
  )
})

export const TurnView = memo(function TurnView({
  chatKey,
  sessionId,
  turn,
  agents,
  hidden,
  tail,
  live
}: {
  chatKey: string
  sessionId?: string | null
  turn: Turn
  agents: Record<string, AgentProgress>
  /** Text blocks drawn by the live preview instead (lib/cliChat previewHides). */
  hidden?: ReadonlySet<string>
  /** The live preview of the reply in flight: drawn where its transcript text goes. */
  tail?: ReactNode
  /** The turn is still running: a folded run at its end shows the call in hand. */
  live?: boolean
}): JSX.Element {
  const t = useT()
  // The turn's answer, for the copy button.
  const reply = turn.blocks
    .filter((b): b is Extract<Block, { kind: 'text' }> => b.kind === 'text')
    .map((b) => b.text)
    .join('\n\n')
  return (
    <>
      {turn.user && <UserBubble key={sessionId} chatKey={chatKey} user={turn.user} />}
      {(turn.blocks.length > 0 || turn.usage || tail) && (
        <div className="chat-turn assistant cli-chat-assistant">
          {foldTools(turn.blocks).map((u) => {
            // In flight only while nothing follows it: once the reply streams, the run is behind it.
            if (u.kind === 'tools') return <ToolFold key={u.key} tools={u.tools} live={!!live && u.tail && !tail} />
            const b = u.block
            switch (b.kind) {
              case 'choice':
                return <Answers key={b.key} replies={b.replies} />
              case 'text':
                if (hidden?.has(b.key)) return null
                return (
                  <div key={b.key} className="chat-assistant-text">
                    <Markdown text={b.text} cliReply />
                  </div>
                )
              case 'thinking':
                // Withheld thinking (empty text) has nothing to fold: no row at all.
                if (!b.text) return null
                return (
                  <Reasoning key={b.key} className="cli-chat-thinking">
                    <ReasoningTrigger label={t('clichat.thinking')} />
                    <ReasoningContent className="cli-chat-thinking-body">
                      {b.text}
                    </ReasoningContent>
                  </Reasoning>
                )
              case 'tool': {
                // Agent/Task calls carry their subagent's progress; the agent
                // map changes as it runs, so only those rows see it.
                const agent = agents[b.tool.toolId]
                return <ToolRowView key={b.tool.key} block={b} agent={agent} />
              }
              case 'note':
                // What the CLI wrote for the model when it compacted (a page of
                // English): there to be opened, not read on the way past.
                if (b.level === 'summary')
                  return (
                    <Reasoning key={b.key} className="cli-chat-thinking">
                      <ReasoningTrigger label={t('clichat.compactSummary')} />
                      <ReasoningContent className="cli-chat-thinking-body">{b.text}</ReasoningContent>
                    </Reasoning>
                  )
                return (
                  <CliNote key={b.key} level={b.level}>
                    {b.level === 'interrupted' ? t('clichat.interrupted') : b.text}
                  </CliNote>
                )
              case 'compact':
                return (
                  <div key={b.key} className="cli-chat-compact">
                    {t('clichat.compact', {
                      trigger: t(b.trigger === 'manual' ? 'clichat.compact.manual' : 'clichat.compact.auto'),
                      tokens: tokens(b.preTokens)
                    })}
                  </div>
                )
            }
          })}
          {tail}
          {turn.usage && (
            <div
              className="cli-chat-usage"
              // The cache figures are sums over the turn's requests: what was billed, not a size.
              title={t('clichat.usageDetail', {
                read: tokens(turn.usage.cacheRead),
                write: tokens(turn.usage.cacheWrite),
                input: tokens(turn.usage.input)
              })}
            >
              {t('clichat.usage', {
                n: turn.usage.requests,
                context: tokens(turn.usage.context),
                out: tokens(turn.usage.output)
              })}
              {turn.durationMs != null && ` · ${(turn.durationMs / 1000).toFixed(1)}s`}
              {reply && <CopyBtn code={reply} title={t('chat.copyMessage')} />}
            </div>
          )}
        </div>
      )}
    </>
  )
})
