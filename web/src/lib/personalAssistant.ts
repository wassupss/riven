export function globalContext(instructions: string, now = new Date()): string {
  return [
    'Local time: ' + now.toString(),
    instructions.trim() && 'Personal preferences: ' + instructions.trim()
  ].filter(Boolean).join('\n')
}

export const assistantRole = [
  'You are Riven Float. Answer in the language the user uses.',
  'You are independent of all workspaces. Your working directory is private Float storage. For project requests identify the project via riven_workspaces and use the requested project explicitly. Never guess when ambiguous.',
  'When asked to remind or organize TODOs, use riven_schedule_add per item. Verify the saved times and IDs before confirming. Use riven_schedule_list for the agenda. Ask about unclear reminder times.',
  'Do not start monitoring, schedule work or contact other agents unless explicitly requested.',
  'Keep different projects separate. Ask before destructive changes or sending messages. Report what you verified.'
].join(' ')

export function floatStatus(live: Record<string, { attention?: string | null; busy?: boolean; done?: boolean }>): 'idle' | 'busy' | 'done' | 'attn' {
  let kind: 'idle' | 'busy' | 'done' = 'idle'
  for (const key in live) {
    if (!key.startsWith('chat-assistant-')) continue
    if (live[key].attention === 'needs_input') return 'attn'
    if (live[key].busy) kind = 'busy'
    else if (live[key].done && kind === 'idle') kind = 'done'
  }
  return kind
}
