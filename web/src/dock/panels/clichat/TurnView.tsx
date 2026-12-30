import { memo, useEffect, useState, useLayoutEffect } from 'react'
import { Ban, Bot, Brain, Check, FilePenLine, FileText, Forward, ImageOff, Layers3, MessageCircleQuestion, Puzzle, Search, SquareTerminal, XCircle } from 'lucide-react'
import { StatusIcon } from '@/components/ui/status-icon'
import { useDrainedText } from '../../../lib/textDrain'
import Markdown from '../../../components/Markdown'
import { Plan } from '@/components/ui/plan'
import { TraceLine } from '@/components/ui/trace'
import { CodeBlock } from '@/components/ui/code-block'
import { Button } from '@/components/ui/button'
import { Reasoning, ReasoningContent, ReasoningTrigger } from '@/components/ui/reasoning'
import { viewImage } from '../../../components/ImageLightbox'
import { useT } from '../../../i18n'
import { wakeTitles } from '../../../lib/wake'
import { toolOutcome, type ToolOutcome } from '../../../lib/toolOutcome'
import { wakeNotices } from '../../../state/cliChats'
import { CopyBtn, openCodeFile } from '../chatkit/Code'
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
  type ReplyMark,
  type ToolRow,
  type Turn
} from '../../../lib/cliChat'
import { CliNote } from './Note'
import { CompactBoundary } from './Compaction'
import { Answers } from './Answers'
import { AgentLine } from './AgentLine'

// One label for each tool outcome.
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

const ToolDetails = memo(function ToolDetails({ tool, agent }: { tool: ToolRow; agent?: AgentProgress }) {
  const t = useT()
  const code = toolCode(tool.name, tool.input)
  const path = code?.path
  const result = tool.result?.text
  const receipt = (tool.name === 'Agent' || tool.name === 'Task') && /^Async agent launched/.test(result?.trimStart() ?? '')
  const title = path?.split(/[\\/]/).pop() || (code?.diff ? 'diff' : t('clichat.command'))
  return (
    <>
      {agent && <AgentLine a={agent} />}
      {code && (
        <CodeBlock
          code={code.code}
          kind={code.diff ? 'diff' : path ? 'code' : 'command'}
          title={title}
          action={path && code.diff && (
            <Button variant="ghost" title={path} onClick={() => openCodeFile(path)}>{t('chat.viewDiff')}</Button>
          )}
        />
      )}
      {!code && !agent && toolSummary(tool.name, tool.input) && (
        <div className="ui-trace-detail">{toolSummary(tool.name, tool.input)}</div>
      )}
      {result && !receipt && <CodeBlock code={result} kind="output" title={t('clichat.output')} />}
    </>
  )
})

function traceIcon(name: string) {
  switch (name) {
    case 'Read': return FileText
    case 'Edit': case 'Write': case 'MultiEdit': case 'NotebookEdit': return FilePenLine
    case 'Bash': case 'exec': case 'code': return SquareTerminal
    case 'Grep': case 'Glob': case 'WebSearch': return Search
    case 'Agent': case 'Task': return Bot
    case 'AskUserQuestion': return MessageCircleQuestion
    default: return Puzzle
  }
}

const ToolRowView = memo(function ToolRowView({ block, agent }: {
  block: Extract<Block, { kind: 'tool' }>
  agent?: AgentProgress
}): JSX.Element {
  const { tool } = block
  const state = agent?.done && !tool.result ? 'done' : toolOutcome(!tool.result || (!!agent && !agent.done), tool.result)
  const Icon = traceIcon(tool.name)
  const t = useT()
  const label = t(TOOL_LABEL[state])
  return (
    <TraceLine
      agentId={tool.name === 'Agent' || tool.name === 'Task' ? tool.toolId : undefined}
      icon={<Icon size={15} aria-hidden />}
      label={agent?.agentType || toolLabel(tool.name)}
      description={agent?.description || toolSummary(tool.name, tool.input)}
      status={agent && (state === 'running' || state === 'done') ? (
        <span className="ui-trace-status" data-state={state}>
          {state === 'running' ? <StatusIcon kind="busy" /> : <Check size={13} aria-label={label} />}
          {t('clichat.agent.tools', { n: agent.tools })}
        </span>
      ) : state === 'done' ? <Check size={13} aria-label={label} /> : (
        <span className="ui-trace-status" data-state={state}>
          {state === 'running' ? <StatusIcon kind="busy" /> : state === 'error' ? <XCircle size={13} /> : <Ban size={13} />}
          {label}
        </span>
      )}
    >
      <ToolDetails tool={tool} agent={agent} />
    </TraceLine>
  )
})

const ToolFold = memo(function ToolFold({ tools, live }: {
  tools: Extract<Block, { kind: 'tool' }>[]
  live: boolean
}): JSX.Element {
  const t = useT()
  const failed = tools.filter(({ tool }) => toolOutcome(!tool.result, tool.result) === 'error').length
  const cur = currentTool(tools, live)?.tool
  const summary = cur
    ? [toolLabel(cur.name), toolSummary(cur.name, cur.input)].filter(Boolean).join(' ')
    : toolTally(tools).map(([name, n]) => n > 1 ? name + ' ×' + n : name).join(' · ')
  return (
    <TraceLine
      icon={cur && !cur.result ? <StatusIcon kind="busy" size={15} /> : <Layers3 className="cli-chat-layers" size={15} aria-hidden />}
      label={t('clichat.toolFold', { n: tools.length })}
      description={summary}
      status={failed > 0 && <span className="ui-trace-status" data-state="error">{t('clichat.toolFoldFailed', { n: failed })}</span>}
    >
      {tools.map((b) => <ToolRowView key={b.tool.key} block={b} />)}
    </TraceLine>
  )
})

const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect

interface Stream {
  text: string
  marks?: ReplyMark[]
  keys: string[]
  final: boolean
  onGrow: () => void
  onSettled: () => void
}

// Keep the same Markdown subtree across handoff. Only the streaming
// block schedules frames, and completed blocks retain no animation buffer.
export const ReplyText = memo(function ReplyText({ text, stream }: { text: string; stream?: Stream }) {
  const landed = !!stream?.keys.length
  const drawn = useDrainedText(stream ? text : null, landed)
  const shown = stream ? drawn : text
  const grow = stream?.onGrow
  const settle = stream?.onSettled
  const final = stream?.final
  const complete = drawn === text
  useBeforePaint(() => { grow?.() }, [shown, grow])
  useEffect(() => {
    if (!final || !settle) return
    if (landed) {
      if (complete) settle()
      return
    }
    // Stop can precede the transcript. Only abandon an orphaned preview.
    const timer = window.setTimeout(settle, 5000)
    return () => window.clearTimeout(timer)
  }, [final, landed, complete, settle])
  return (
    <div className="chat-assistant-text">
      <Markdown text={shown} cliReply marks={stream?.marks} />
    </div>
  )
})

export const TurnView = memo(function TurnView({
  chatKey,
  sessionId,
  turn,
  agents,
  stream,
  live
}: {
  chatKey: string
  sessionId?: string | null
  turn: Turn
  agents: Record<string, AgentProgress>
  stream?: Stream
  /** The turn is still running: a folded run at its end shows the call in hand. */
  live?: boolean
}): JSX.Element {
  const t = useT()
  // No transcript id exists until the CLI flushes the text. Key each
  // reply by its position within the turn, independent of tools and thoughts.
  const units = foldTools(turn.blocks)
  let ordinal = 0
  const pending = stream && !stream.keys.length
  if (pending) units.push({ kind: 'block', block: { kind: 'text', key: '', text: stream.text } })
  // The turn's answer, for the copy button.
  const reply = turn.blocks
    .filter((b): b is Extract<Block, { kind: 'text' }> => b.kind === 'text')
    .map((b) => b.text)
    .join('\n\n')
  return (
    <>
      {turn.user && <UserBubble key={sessionId} chatKey={chatKey} user={turn.user} />}
      {(turn.blocks.length > 0 || turn.usage || stream) && (
        <div className="chat-turn assistant cli-chat-assistant">
          {units.map((u, index) => {
            // In flight only while nothing follows it: once the reply streams, the run is behind it.
            if (u.kind === 'tools') return <ToolFold key={u.key} tools={u.tools} live={!!live && u.tail && !stream} />
            const b = u.block
            switch (b.kind) {
              case 'choice':
                return <Answers key={b.key} replies={b.replies} />
              case 'text': {
                const active = pending ? index === units.length - 1 : stream?.keys[0] === b.key
                const current = active ? stream : undefined
                // Once landed, keep the transcript's actual block boundaries
                // (and individual code controls) through the final settle.
                return <ReplyText key={`reply:${ordinal++}`} text={b.text} stream={current} />
              }
              case 'thinking':
                // Withheld thinking (empty text) has nothing to fold: no row at all.
                if (!b.text) return null
                return (
                  <TraceLine key={b.key} icon={<Brain className="cli-chat-brain" size={15} aria-hidden />} label={t('clichat.thinking')}>
                    <div className="cli-chat-thoughts">{b.text}</div>
                  </TraceLine>
                )
              case 'tool': {
                if (u.plan) return <Plan key={b.tool.key} steps={u.plan} live={!!live} />
                // Agent/Task calls carry their subagent's progress; the agent
                // map changes as it runs, so only those rows see it.
                const agent = agents[b.tool.toolId]
                return <ToolRowView key={b.tool.key} block={b} agent={agent} />
              }
              case 'note':
                // What the CLI wrote for the model when it compacted (a page of
                // English): there to be opened, not read on the way past.
                if (b.level === 'summary') {
                  const prev = units[index - 1]
                  if (prev?.kind === 'block' && prev.block.kind === 'compact') return null
                  return (
                    <Reasoning key={b.key} className="cli-chat-thinking">
                      <ReasoningTrigger label={t('clichat.compactSummary')} />
                      <ReasoningContent className="cli-chat-thinking-body">{b.text}</ReasoningContent>
                    </Reasoning>
                  )
                }
                return (
                  <CliNote key={b.key} level={b.level}>
                    {b.level === 'interrupted' ? t('clichat.interrupted') : b.text}
                  </CliNote>
                )
              case 'compact': {
                const next = units[index + 1]
                const summary = next?.kind === 'block' && next.block.kind === 'note' && next.block.level === 'summary'
                  ? next.block.text : undefined
                return <CompactBoundary key={b.key} trigger={b.trigger} preTokens={b.preTokens} summary={summary} />
              }
            }
          })}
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
