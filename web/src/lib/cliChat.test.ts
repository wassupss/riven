import { describe, expect, it } from 'vitest'
import {
  currentTool,
  toolActivity,
  foldTools,
  toolLabel,
  toolTally,
  shortStep,
  type Unit,
  type Block,
  withPending,
  type CliModel,
  buildTurns,
  turnWindow,
  canSendQueued,
  lineDiff,
  toolCode,
  compose,
  initialModel,
  isImagePath,
  lastModel,
  mention,
  modeValue,
  outgoing,
  questionAnswers,
  questionsOf,
  recordOf,
  reduce,
  tokens,
  toolSummary,
  userParts,
  type Attachment,
  type CliEvent,
  type CliItem
} from './cliChat'

const K = 'clichat-1'

// The items services/clichat sends for one turn with a tool (hand-written in
// the shape transcript.rs produces).
const turn: CliItem[] = [
  { kind: 'user', key: 'u1:0', text: 'make a note', command: null, images: 0 },
  { kind: 'thinking', key: 'm1:0', text: '' },
  { kind: 'usage', key: 'm1:1', msgId: 'msg_1', model: 'haiku', input: 2, cacheWrite: 100, cacheRead: 900, output: 30 },
  { kind: 'tool', key: 'm2:0', toolId: 't1', name: 'Write', input: { file_path: '/w/note.txt', content: 'hi' } },
  { kind: 'toolResult', key: 'r1:0', toolId: 't1', text: 'File created', isError: false },
  { kind: 'text', key: 'm3:0', msgId: 'msg_2', text: 'written' },
  { kind: 'usage', key: 'm3:1', msgId: 'msg_2', model: 'haiku', input: 2, cacheWrite: 5, cacheRead: 1000, output: 3 },
  { kind: 'turnEnd', key: 'd1:0', durationMs: 1200 }
]

describe('cliChat reduce', () => {
  it('appends, dedupes and resets items', () => {
    let m = initialModel()
    m = reduce(m, { key: K, kind: 'items', reset: false, items: turn.slice(0, 3) })
    m = reduce(m, { key: K, kind: 'items', reset: false, items: turn.slice(2) })
    expect(m.items.map((i) => i.key)).toEqual(turn.map((i) => i.key))
    m = reduce(m, { key: K, kind: 'items', reset: true, items: [turn[0]] })
    expect(m.items).toHaveLength(1)
  })

  it('keeps the preview when a turn ends, until the page has drawn it out', () => {
    const state = (busy: boolean): CliEvent => ({
      key: K,
      kind: 'state',
      busy,
      waiting: false,
      ready: true,
      blocked: null,
      sessionId: 's',
      dead: false,
      terminal: false
    })
    let m = reduce(initialModel(), state(true))
    m = reduce(m, { key: K, kind: 'preview', text: 'one\ntwo' })
    m = reduce(m, state(true))
    expect(m.preview).toBe('one\ntwo')
    m = reduce(m, state(false))
    expect(m.preview).toBe('one\ntwo')
    m = reduce(m, { key: K, kind: 'settle' })
    expect(m.preview).toBeNull()
  })

  it('tracks permission cards until answered or the session dies', () => {
    let m = reduce(initialModel(), { key: K, kind: 'permission', id: 'p1', tool: 'Bash', input: { command: 'ls' } })
    m = reduce(m, { key: K, kind: 'permission', id: 'p1', tool: 'Bash', input: {} })
    expect(m.permissions).toHaveLength(1)
    m = reduce(m, { key: K, kind: 'permissionDone', id: 'p1', decision: 'allow' })
    expect(m.permissions).toHaveLength(0)
    m = reduce(m, { key: K, kind: 'permission', id: 'p2', tool: null, input: null })
    m = reduce(m, { key: K, kind: 'exit', code: 0 })
    expect(m.permissions).toHaveLength(0)
    expect(m.state.dead).toBe(true)
  })
})

describe('buildTurns', () => {
  it('groups a turn, attaches the tool result and sums usage once per item', () => {
    const [t] = buildTurns(turn)
    expect(t.user?.text).toBe('make a note')
    expect(t.blocks.map((b) => b.kind)).toEqual(['thinking', 'tool', 'text'])
    const tool = t.blocks[1]
    expect(tool.kind === 'tool' && tool.tool.result?.text).toBe('File created')
    expect(t.usage).toMatchObject({ requests: 2, input: 4, cacheWrite: 105, cacheRead: 1900, output: 33 })
    expect(t.durationMs).toBe(1200)
  })

  it('starts a new stretch at a compaction and tolerates items before any prompt', () => {
    const turns = buildTurns([
      { kind: 'note', key: 'n:0', level: 'command', text: 'Set model' },
      ...turn,
      { kind: 'compact', key: 'c:0', trigger: 'manual', preTokens: 5000 },
      { kind: 'note', key: 's:0', level: 'summary', text: 'summary' },
      { kind: 'toolResult', key: 'x:0', toolId: 'missing', text: 'orphan', isError: true }
    ])
    expect(turns).toHaveLength(3)
    expect(turns[0].user).toBeNull()
    expect(turns[2].blocks.map((b) => b.kind)).toEqual(['compact', 'note'])
  })
})

describe('helpers', () => {
  it('summarises tools by their recognisable argument', () => {
    expect(toolSummary('Bash', { command: 'npm test\n--watch' })).toBe('npm test')
    expect(toolSummary('Read', { file_path: '/a/b.ts' })).toBe('/a/b.ts')
    expect(toolSummary('X', null)).toBe('')
    expect(toolSummary('Grep', { pattern: 'x'.repeat(200) }).length).toBe(141)
  })

  it('formats tokens and cleans outgoing text', () => {
    expect(tokens(999)).toBe('999')
    expect(tokens(46698)).toBe('46.7k')
    expect(tokens(205272)).toBe('205k')
    expect(outgoing('  hi  \n')).toBe('  hi')
    expect(outgoing(' / ')).toBeNull()
    expect(outgoing('/compact')).toBe('/compact')
  })
})

describe('attachments', () => {
  it('mentions files the way the CLI reads them', () => {
    expect(mention('/w/src/a.ts')).toBe('@/w/src/a.ts')
    // As sent in the live probe: a path with a space, quoted.
    expect(mention('/t/att/notes file.txt')).toBe('@"/t/att/notes file.txt"')
    expect(mention('/t/say "hi".md')).toBe('@"/t/say \\"hi\\".md"')
    expect(isImagePath('/a/Shot.PNG') && isImagePath('x.jpeg') && !isImagePath('x.heic')).toBe(true)
  })

  it('composes text, file mentions and image pastes', () => {
    const atts: Attachment[] = [
      { id: '1', name: 'red square.png', path: '/t/red square.png', image: true },
      { id: '2', name: 'notes file.txt', path: '/t/notes file.txt', image: false },
      { id: '3', name: 'b.rs', path: '/w/b.rs', image: false }
    ]
    expect(compose('look at these  \n', atts)).toEqual({
      text: 'look at these @"/t/notes file.txt" @/w/b.rs',
      images: ['/t/red square.png']
    })
    expect(compose('', [atts[0]])).toEqual({ text: '', images: ['/t/red square.png'] })
  })

  it('draws a sent message: image markers out, mentions as chips', () => {
    // The text 2.1.330 recorded for the probe's two messages.
    expect(userParts('What color is this image? One word.[Image #1]')).toEqual([
      { kind: 'text', text: 'What color is this image? One word.' }
    ])
    expect(userParts('Tell me the secret word in @"/t/att/notes file.txt" in one word.')).toEqual([
      { kind: 'text', text: 'Tell me the secret word in ' },
      { kind: 'file', path: '/t/att/notes file.txt', name: 'notes file.txt' },
      { kind: 'text', text: ' in one word.' }
    ])
    expect(userParts('ask @alice about @src/x.ts')).toEqual([
      { kind: 'text', text: 'ask @alice about ' },
      { kind: 'file', path: 'src/x.ts', name: 'x.ts' }
    ])
    expect(userParts('[Image #1][Image #2]')).toEqual([])
    expect(recordOf('b344ddc7-0072-4798-8816-d43ba2c73323:0')).toBe('b344ddc7-0072-4798-8816-d43ba2c73323')
  })
})

describe('header, questions, agents', () => {
  it('reads the model of the last reply and folds modes', () => {
    expect(lastModel(turn)).toBe('haiku')
    expect(lastModel([])).toBeNull()
    expect(modeValue('manual')).toBe('default')
    expect(modeValue(null)).toBe('default')
    expect(modeValue('plan')).toBe('plan')
  })

  it('builds AskUserQuestion answers from the card', () => {
    // The input 2.1.330 sent with its PermissionRequest (plus a multi-select).
    const qs = questionsOf({
      questions: [
        { question: 'Which fruit do you prefer?', header: 'Fruit', multiSelect: false, options: [{ label: 'Apple' }, { label: 'Banana' }] },
        { question: 'Sides?', multiSelect: true, options: [{ label: 'A' }, { label: 'B' }, { bad: 1 }] }
      ]
    })
    expect(qs[1].options).toHaveLength(2)
    expect(questionAnswers(qs, { 0: ['Banana'] }, {})).toBeNull()
    expect(questionAnswers(qs, { 0: ['Banana'], 1: ['A', 'B'] }, {})).toEqual({
      'Which fruit do you prefer?': 'Banana',
      'Sides?': ['A', 'B']
    })
    expect(questionAnswers(qs, { 1: ['A'] }, { 0: ' Kiwi ', 1: 'C' })).toEqual({
      'Which fruit do you prefer?': 'Kiwi',
      'Sides?': ['A', 'C']
    })
    expect(questionsOf(null)).toEqual([])
  })

  it('keeps questions apart from permissions and indexes agents by their call', () => {
    let m = reduce(initialModel(), { key: K, kind: 'question', id: 'q1', tool: 'AskUserQuestion', input: { questions: [] } })
    m = reduce(m, { key: K, kind: 'permission', id: 'p1', tool: 'Bash', input: {} })
    expect([m.questions.length, m.permissions.length]).toEqual([1, 1])
    m = reduce(m, { key: K, kind: 'permissionDone', id: 'q1', decision: 'terminal' })
    expect([m.questions.length, m.permissions.length]).toEqual([0, 1])
    m = reduce(m, {
      key: K,
      kind: 'agents',
      agents: [
        { agentId: 'a1', toolId: 'toolu_1', description: 'Run echo', agentType: 'general-purpose', tools: 1, lastTool: 'Bash: echo', lastText: null, steps: [], done: false }
      ]
    })
    expect(m.agents.toolu_1.tools).toBe(1)
    m = reduce(m, { key: K, kind: 'meta', title: 'Image color question' })
    expect(m.title).toBe('Image color question')
  })
})

describe('tool code', () => {
  it('diffs an edit by lines', () => {
    expect(lineDiff('a\nb\nc', 'a\nx\nc')).toBe(' a\n-b\n+x\n c')
    expect(lineDiff('', 'x')).toBe('+x')
  })
  it('picks what a tool row shows', () => {
    expect(toolCode('Edit', { file_path: '/a', old_string: 'x', new_string: 'y' })).toEqual({ code: '-x\n+y', diff: true, path: '/a' })
    expect(toolCode('Bash', { command: 'ls' })).toEqual({ code: 'ls', diff: false, path: null })
    expect(toolCode('MultiEdit', { file_path: '/a', edits: [{ old_string: 'a', new_string: 'b' }] })?.code).toBe('-a\n+b')
    expect(toolCode('Read', { file_path: '/a' })).toBeNull()
  })
})

describe('queue', () => {
  const idle = initialModel().state
  it('sends the next queued message only into a free CLI', () => {
    expect(canSendQueued({ ...idle, ready: true })).toBe(true)
    expect(canSendQueued({ ...idle, ready: true, busy: true })).toBe(false)
    expect(canSendQueued({ ...idle, ready: true, waiting: true })).toBe(false)
    expect(canSendQueued({ ...idle, ready: true, menu: { title: '', options: [], selected: 0 } })).toBe(false)
    expect(canSendQueued({ ...idle, ready: false })).toBe(false)
    expect(canSendQueued({ ...idle, ready: true, held: true })).toBe(false)
    expect(canSendQueued({ ...idle, ready: true, queue: 1 })).toBe(false)
    expect(canSendQueued({ ...idle, parked: true })).toBe(true)
    expect(canSendQueued({ ...idle, ready: true, dead: true })).toBe(false)
    expect(canSendQueued({ ...idle, ready: true, terminal: true })).toBe(false)
  })
})

describe('live preview vs transcript', () => {
  const K = 'k1'
  it('a landed text stays on screen as the preview, its transcript copy hidden until the turn ends', () => {
    let m = initialModel()
    m = reduce(m, { key: K, kind: 'state', busy: true, dead: false } as never)
    m = reduce(m, { key: K, kind: 'preview', text: 'hello world' } as never)
    m = reduce(m, {
      key: K,
      kind: 'items',
      reset: false,
      items: [{ kind: 'text', key: 'a1', msgId: 'm1', text: 'hello world' }]
    } as never)
    expect(m.preview).toBe('hello world')
    expect(m.previewHides).toEqual(['a1'])
    // The turn ended: the landed reply stays until the panel has drawn it out.
    m = reduce(m, { key: K, kind: 'state', busy: false, dead: false } as never)
    expect(m.preview).toBe('hello world')
    expect(m.previewHides).toEqual(['a1'])
    m = reduce(m, { key: K, kind: 'settle' } as never)
    expect(m.preview).toBeNull()
    expect(m.previewHides).toEqual([])
  })
  it('a turn that ends before its text lands keeps the preview for the transcript copy', () => {
    let m = initialModel()
    m = reduce(m, { key: K, kind: 'state', busy: true, dead: false } as never)
    m = reduce(m, { key: K, kind: 'preview', text: 'half' } as never)
    m = reduce(m, { key: K, kind: 'state', busy: false, dead: false } as never)
    expect(m.preview).toBe('half')
    m = reduce(m, { key: K, kind: 'items', reset: false, items: [{ key: 'a1', kind: 'text', text: 'half done' }] } as never)
    expect(m.preview).toBe('half done')
    expect(m.previewHides).toEqual(['a1'])
  })
  it('a tool after the streamed text ends the preview, so the text goes in order', () => {
    let m = initialModel()
    m = reduce(m, { key: K, kind: 'state', busy: true, dead: false } as never)
    m = reduce(m, { key: K, kind: 'preview', text: 'still typing' } as never)
    m = reduce(m, {
      key: K,
      kind: 'items',
      reset: false,
      items: [{ kind: 'tool', key: 't1', toolId: 'x', name: 'Read', input: {} }]
    } as never)
    expect(m.preview).toBeNull()
    expect(m.previewHides).toEqual([])
  })
  it('a new streamed message brings back what the last one hid', () => {
    let m = initialModel()
    m = reduce(m, { key: K, kind: 'state', busy: true, dead: false } as never)
    m = reduce(m, { key: K, kind: 'preview', text: 'first' } as never)
    m = reduce(m, {
      key: K,
      kind: 'items',
      reset: false,
      items: [{ kind: 'text', key: 'a1', msgId: 'm1', text: 'first' }]
    } as never)
    m = reduce(m, { key: K, kind: 'preview', text: 'second' } as never)
    expect(m.preview).toBe('second')
    expect(m.previewHides).toEqual([])
  })
})

describe('live preview covers the whole reply', () => {
  it('two paragraphs landing one after the other stay one preview, none shown twice', () => {
    let m = initialModel()
    m = reduce(m, { key: K, kind: 'items', reset: false, items: [{ key: 'u1', kind: 'user', text: 'hi', command: null, images: 0 }] } as never)
    m = reduce(m, { key: K, kind: 'state', busy: true, dead: false } as never)
    m = reduce(m, { key: K, kind: 'preview', text: 'first' } as never)
    m = reduce(m, { key: K, kind: 'items', reset: false, items: [{ key: 'a1', kind: 'text', msgId: 'm', text: 'first' }] } as never)
    expect(m.preview).toBe('first')
    m = reduce(m, { key: K, kind: 'items', reset: false, items: [{ key: 'a2', kind: 'text', msgId: 'm', text: 'second' }] } as never)
    expect(m.preview).toBe('first\n\nsecond')
    expect(m.previewHides).toEqual(['a1', 'a2'])
  })
})

describe('pending messages', () => {
  const user = (key: string, text: string): CliItem => ({ kind: 'user', key, text, command: null, images: 0 })
  const sent = (m: CliModel, id: string, text: string): CliModel => reduce(m, { key: 'k', kind: 'sent', id, text })
  it('shows a sent message until the transcript has it', () => {
    let m = sent(initialModel(), 'a', 'hello')
    expect(withPending(m).map((i) => i.key)).toEqual(['pending:a'])
    m = reduce(m, { key: 'k', kind: 'items', reset: false, items: [user('u1', 'hello')] })
    expect(m.pending).toEqual([])
    expect(withPending(m).map((i) => i.key)).toEqual(['u1'])
  })
  it('takes them in order, and a reload only takes the one it holds', () => {
    let m = sent(sent(initialModel(), 'a', 'one'), 'b', 'two')
    m = reduce(m, { key: 'k', kind: 'items', reset: false, items: [user('u1', 'one')] })
    expect(m.pending.map((p) => p.id)).toEqual(['b'])
    m = reduce(m, { key: 'k', kind: 'items', reset: true, items: [user('u0', 'old'), user('u1', 'one')] })
    expect(m.pending.map((p) => p.id)).toEqual(['b'])
    m = reduce(m, { key: 'k', kind: 'items', reset: true, items: [user('u1', 'one'), user('u2', ' two\n')] })
    expect(m.pending).toEqual([])
  })
  it('lets go of what never landed when the turn ends', () => {
    const m = reduce(sent(initialModel(), 'a', 'x'), { key: 'k', kind: 'turnDone', reply: '', error: null, interrupted: false })
    expect(m.pending).toEqual([])
  })
})

describe('folding tool calls', () => {
  const tool = (i: number, name = 'Read', done = true): Block => ({
    kind: 'tool',
    tool: { key: `t${i}`, toolId: `id${i}`, name, input: {}, result: done ? { text: '', isError: false } : null }
  })
  type ToolBlock = Extract<Block, { kind: 'tool' }>
  const text = (k: string): Block => ({ kind: 'text', key: k, text: 'x' })
  const shape = (u: Unit[]): string => u.map((x) => (x.kind === 'tools' ? `[${x.tools.length}${x.tail ? '!' : ''}]` : x.block.kind[0])).join('')
  it('folds two or more in a row, and leaves one alone', () => {
    expect(shape(foldTools([tool(1), text('a')]))).toBe('tt')
    expect(shape(foldTools([tool(1), tool(2), text('a'), tool(3), tool(4), tool(5)]))).toBe('[2]t[3!]')
  })
  it('keeps its identity as the run grows', () => {
    const run = [1, 2, 3].map((i) => tool(i))
    expect((foldTools(run.slice(0, 2))[0] as { key: string }).key).toBe((foldTools(run)[0] as { key: string }).key)
  })
  it('does not fold subagents, and withheld thinking does not break a run', () => {
    const blocks = [tool(1), { kind: 'thinking', key: 'k', text: '' } as Block, tool(2), tool(3, 'Agent'), tool(4)]
    expect(shape(foldTools(blocks))).toBe('[2]tt')
  })
  it('shows the call in hand', () => {
    const run = [tool(1), tool(2, 'Bash', false), tool(3, 'Grep', false)] as ToolBlock[]
    expect(currentTool(run, false)?.tool.name).toBe('Bash')
    const done = [tool(1), tool(2, 'Bash')] as ToolBlock[]
    expect(currentTool(done, true)?.tool.name).toBe('Bash')
    expect(currentTool(done, false)).toBeNull()
  })
  it('says what a run was made of', () => {
    expect(toolTally([tool(1), tool(2), tool(3, 'Bash'), tool(4)] as ToolBlock[])).toEqual([
      ['Read', 3],
      ['Bash', 1]
    ])
  })
  it('drops the server prefix of an MCP tool', () => {
    expect(toolLabel('mcp__riven__riven_add_root')).toBe('riven_add_root')
    expect(toolLabel('mcp__claude_ai_Notion__notion-search')).toBe('notion-search')
    expect(toolLabel('Bash')).toBe('Bash')
  })
  it('keeps the file name of a long path in a step', () => {
    expect(shortStep('Read: /a/b/c/src/README.md')).toBe('Read …/src/README.md')
    expect(shortStep('Bash: sleep 4')).toBe('Bash: sleep 4')
    expect(shortStep('SubagentHandback')).toBe('SubagentHandback')
  })
})

describe('turn usage', () => {
  it('reports the size of the last request, not the reads of all of them', () => {
    const usage = (key: string, read: number): CliItem => ({ kind: 'usage', key, msgId: key, model: 'm', input: 2, cacheWrite: 1000, cacheRead: read, output: 100 })
    const [turn] = buildTurns([{ kind: 'user', key: 'u', text: 'hi', command: null, images: 0 }, usage('a', 450_000), usage('b', 460_000)])
    expect(turn.usage?.cacheRead).toBe(910_000)
    expect(turn.usage?.context).toBe(461_002)
    expect(tokens(4_918_000)).toBe('4.9M')
    expect(tokens(461_002)).toBe('461k')
  })
})

it('tracks concurrent calls until their own results arrive and clears old work on a new turn', () => {
  const call = (id: string) => ({ kind: 'tool' as const, key: id, toolId: id, name: 'Bash', input: { command: id } })
  const items = [call('first'), call('second'), { kind: 'toolResult' as const, key: 'r', toolId: 'second', isError: true, text: '' }]
  expect(toolActivity(items, 0)).toEqual({ calls: 2, detail: 'Bash · first' })
  expect(toolActivity(items, items.length)).toEqual({ calls: 0, detail: '' })
})

it('only uses new replies for the live model, never a resumed transcript', () => {
  const usage: CliItem = { kind: 'usage', key: 'a', msgId: 'a', model: 'claude-opus-5-5', input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }
  const history = reduce(initialModel(), { key: 'p', kind: 'items', reset: true, items: [usage] })
  expect(history.liveModel).toBeNull()
  const active = reduce(history, { key: 'p', kind: 'items', reset: false, items: [{ ...usage, key: 'b', model: 'claude-opus-5-6' }] })
  expect(active.liveModel).toBe('claude-opus-5-6')
  expect(reduce(active, { ...active.state, key: 'p', kind: 'state', model: 'sonnet' }).liveModel).toBeNull()
})

describe('answers in the CLI transcript', () => {
  const choice = {
    kind: 'choice' as const, key: 'c', after: 'm2:0',
    replies: [{ question: 'Which checks?', answers: ['Build', 'Test'] }]
  }
  it('keeps answers after the question and before the follow-up in the same turn', () => {
    const [first] = buildTurns(turn, [choice])
    expect(first.blocks.map((b) => b.kind)).toEqual(['thinking', 'tool', 'choice', 'text'])
    expect(first.blocks[2]).toEqual(choice)
    expect(first.usage?.requests).toBe(2)
  })
  it('shows a Codex terminal reply once, including after reloading the transcript', () => {
    const reply: CliItem = { kind: 'answer', key: 'a', question: 'Which checks?', answer: 'Build' }
    const items = turn.flatMap((it) => it.key === choice.after ? [it, reply] : [it])
    for (const live of [[], [choice]]) {
      const { turns, total } = turnWindow(items, live, 10)
      expect(total).toBe(1)
      expect(turns[0].blocks.map((b) => b.kind)).toEqual(['thinking', 'tool', 'choice', 'text'])
      expect(turns[0].blocks[2]).toMatchObject({ replies: [{ question: reply.question, answers: expect.arrayContaining(['Build']) }] })
    }
  })
  it('restores Claude terminal answers and keeps a local answer only once', () => {
    const items: CliItem[] = [
      turn[0], { kind: 'tool', key: choice.after, toolId: 'ask', name: 'AskUserQuestion', input: {} },
      { kind: 'toolResult', key: 'result', toolId: 'ask', text: 'done', isError: false, replies: choice.replies },
      { kind: 'text', key: 'next', msgId: 'next', text: 'OK' }
    ]
    for (const live of [[], [choice]]) {
      const [t] = buildTurns(items, live)
      expect(t.blocks.map((b) => b.kind)).toEqual(['tool', 'choice', 'text'])
      expect(t.blocks[1]).toMatchObject({ replies: choice.replies })
    }
  })
  it('keeps startup answers before the first message and omits answers on a removed branch', () => {
    const [before, first] = buildTurns(turn, [{ ...choice, after: null }, { ...choice, after: 'missing' }])
    expect(before.blocks.map((b) => b.kind)).toEqual(['choice'])
    expect(first.blocks.some((b) => b.kind === 'choice')).toBe(false)
  })
})

it('builds only the requested history and can expand and return to the latest 50 turns', () => {
  const items: CliItem[] = [{ kind: 'note', key: 'start', level: 'command', text: 'start' }]
  for (let i = 0; i < 10000; i++) {
    items.push({ kind: 'user', key: String(i), text: 'hi', command: null, images: 0 })
  }
  items.push({ kind: 'compact', key: 'end', trigger: 'manual', preTokens: 5000 })
  const all = buildTurns(items)
  for (const limit of [1, 50, 100, 10002, 50]) {
    expect(turnWindow(items, [], limit)).toEqual({ total: all.length, turns: all.slice(-limit) })
  }
})

it('keeps Codex commentary above tools and drains the answer across separate usage and completion events', () => {
  let m = initialModel()
  m = reduce(m, { ...m.state, key: K, kind: 'state', busy: true, codexSettings: { model: 'gpt-6.3-astra' } })
  m = reduce(m, { key: K, kind: 'preview', text: '확인 중' })
  m = reduce(m, { key: K, kind: 'items', reset: false, items: [
    { kind: 'text', key: 'intro', msgId: 'a', text: '확인 중입니다.' }, turn[3], turn[4]
  ] })
  expect(m.preview).toBeNull()
  expect(m.previewHides).toEqual([])
  m = reduce(m, { key: K, kind: 'preview', text: 'writ' })
  for (const item of turn.slice(5)) {
    m = reduce(m, { key: K, kind: 'items', reset: false, items: [item] })
    expect(m.preview).toBe('written')
    expect(m.previewHides).toEqual(['m3:0'])
  }
  m = reduce(m, { key: K, kind: 'settle' })
  expect(m.preview).toBeNull()
  expect(buildTurns(m.items)[0].blocks.map(b => b.kind)).toEqual(['text', 'tool', 'text'])
})

it('leaves the completed answer above the next automatically sent message', () => {
  let m = initialModel()
  m = reduce(m, { key: K, kind: 'preview', text: 'writ' })
  m = reduce(m, { key: K, kind: 'items', reset: false, items: [turn[5]] })
  expect(m.previewHides).toHaveLength(1)
  m = reduce(m, { key: K, kind: 'sent', id: 'next', text: '다음 질문' })
  expect(m.preview).toBeNull()
  expect(m.previewHides).toEqual([])
  expect(withPending(m).map(i => i.kind)).toEqual(['text', 'user'])
})

it('shows an image-only paste immediately and releases the temporary preview when the record arrives', () => {
  const preview = 'data:image/png;base64,AAAA'
  const m = reduce(initialModel(), { key: K, kind: 'sent', id: 'paste', text: '', previews: [preview] })
  expect(withPending(m)[0]).toMatchObject({ kind: 'user', images: 1, previews: [preview] })
  const item: CliItem = { kind: 'user', key: 'codex-24:0', text: '', images: 1, command: null }
  const landed = reduce(m, { key: K, kind: 'items', reset: false, items: [item] })
  expect(landed.pending).toEqual([])
  expect(withPending(landed)).toEqual([item])
  expect(recordOf(item.key)).toBe('codex-24')
})

it('keeps the original draft through the prompt echo only until the first answer or cancellation', () => {
  const draft = { raw: 'make a note', atts: [] }
  const sent = reduce(initialModel(), { key: K, kind: 'sent', id: '1', text: draft.raw, draft })
  const echoed = reduce(sent, { key: K, kind: 'items', reset: false, items: turn.slice(0, 3) })
  expect(echoed.recoverable).toEqual(draft)
  expect(reduce(echoed, { key: K, kind: 'preview', text: 'answer' }).recoverable).toBeUndefined()
  for (const item of [turn[3], turn[5]]) {
    expect(reduce(echoed, { key: K, kind: 'items', reset: false, items: [item] }).recoverable).toBeUndefined()
  }
  expect(reduce(echoed, { key: K, kind: 'turnDone', reply: '', error: null, interrupted: true }).recoverable).toBeUndefined()
})

it('reveals the original Markdown and ignores late screen previews during a Codex approval', () => {
  const m = initialModel()
  const state = { ...m.state, kind: 'state' as const, key: K, busy: true, codexSettings: { model: 'codex' } }
  const menu = { title: 'Allow Computer Use?', selected: 0, options: ['Allow', 'Cancel'].map(label => ({ label, input: false })) }
  const original = '| App | Status |\n|---|---|\n| Example | ready |'
  const preview = { key: K, kind: 'preview' as const, text: 'App ───── Status ▸ Ran test' }
  const streaming = reduce(reduce(m, state), preview)
  const landed = reduce(streaming, { key: K, kind: 'items', reset: false, items: [{ kind: 'text', key: 'a', msgId: 'a', text: original }] })
  expect(landed.previewHides).toEqual(['a'])
  const paused = reduce(landed, { ...state, blocked: 'menu', waiting: true, menu })
  expect(paused.preview).toBeNull()
  expect(paused.previewHides).toEqual([])
  expect(paused.items[0]).toMatchObject({ text: original })
  expect(canSendQueued(paused.state)).toBe(false)
  expect(reduce(paused, preview).preview).toBeNull()
  expect(reduce(reduce(paused, state), { ...preview, text: '이어서' }).preview).toBe('이어서')
})

it('releases one queued send per ready state even when the response finishes between renders', () => {
  const sentFrom = { ...initialModel().state, ready: true }
  let m = { ...initialModel(), state: sentFrom }
  m = reduce(m, { kind: 'sent', key: K, id: 'one', text: 'first' })
  m = reduce(m, { kind: 'preview', key: K, text: 'still waiting' })
  expect(canSendQueued(m.state, sentFrom)).toBe(false)
  const state = { ...sentFrom, key: K, kind: 'state' as const }
  m = reduce(m, { ...state, busy: true })
  expect(canSendQueued(m.state, sentFrom)).toBe(false)
  m = reduce(m, { ...state, blocked: 'menu', waiting: true })
  expect(canSendQueued(m.state, sentFrom)).toBe(false)
  m = reduce(m, { ...state, busy: true })
  expect(canSendQueued(m.state, sentFrom)).toBe(false)
  m = reduce(m, state)
  expect(canSendQueued(m.state, sentFrom)).toBe(true)
  expect(canSendQueued(m.state, m.state)).toBe(false)
  expect(canSendQueued({ ...state, compacting: true })).toBe(false)
})
