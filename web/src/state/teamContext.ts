import type { AgentGroup, TeamTask } from './agentGroups'

// What a team member's CLI is told at the start of every turn: who it is on the
// team, who else is, what the goal is and what is left of it. It rides on the
// turn as context (see clichat set_context), so it costs no turn of its own and
// is never out of date when someone joins, leaves or finishes a task.

/** How many tasks the context lists. The rest are counted, not shown. */
export const CONTEXT_TASKS = 12

const short = (s: string, n: number): string => (s.length > n ? s.slice(0, n - 1) + '…' : s)

export function taskLine(t: TeamTask, nameOf: (key: string) => string): string {
  const who = t.owner ? ` (${nameOf(t.owner)})` : ''
  return `- #${t.id} [${t.status}${who}] ${short(t.text, 160)}`
}

export function teamContext(g: AgentGroup, self: string, folderOf: (chatKey: string) => string | null): string {
  const me = g.members.find((m) => m.chatKey === self)
  if (!me) return ''
  const lead = g.members[0]
  const isLead = lead.chatKey === self
  const nameOf = (key: string): string => (key === 'user' ? 'the user' : (g.members.find((m) => m.chatKey === key)?.name ?? key))
  const myFolder = folderOf(self)
  const lines: string[] = []
  lines.push(
    `[riven team] You are "${me.name}", ${isLead ? 'the lead' : 'a member'} of the team "${g.group}".` +
      (myFolder ? ` You work in ${myFolder}.` : '')
  )
  lines.push(`Goal: ${g.goal?.trim() ? short(g.goal.trim(), 400) : '(not set yet)'}`)
  lines.push('Teammates (talk to one with riven_ask_agent(agent=<id>, message)):')
  for (const m of g.members) {
    if (m.chatKey === self) continue
    const f = folderOf(m.chatKey)
    lines.push(`- ${m.name} [${m.chatKey}]${m.chatKey === lead.chatKey ? ', lead' : ''}${f ? `, works in ${f}` : ''}`)
  }
  const open = (g.tasks ?? []).filter((t) => t.status !== 'done')
  const done = (g.tasks ?? []).length - open.length
  if (open.length) {
    lines.push(`Open tasks (${open.length}${done ? `, ${done} done` : ''}):`)
    for (const t of open.slice(0, CONTEXT_TASKS)) lines.push(taskLine(t, nameOf))
    if (open.length > CONTEXT_TASKS) lines.push(`- …and ${open.length - CONTEXT_TASKS} more (riven_team_tasks)`)
  } else {
    lines.push(done ? `Tasks: all ${done} done.` : 'Tasks: none yet.')
  }
  lines.push(
    'How this team works: one goal, finished together. Do the work that belongs to your folder yourself; hand work that belongs to a teammate\'s folder straight to that teammate (it does not have to go through the lead). ' +
      'Keep the task list true with riven_team_tasks: add what you find, claim what you take, finish it with a one-line note. Answer a teammate\'s question in your reply. ' +
      (isLead
        ? 'As the lead: break the goal into tasks, see that each has an owner, and tell the user plainly when the goal is met.'
        : 'When your part is done, say so to whoever asked.')
  )
  return lines.join('\n')
}
