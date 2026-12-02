import { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { C, MONO, RM } from '@/lib/theme'

// Tool calls the way riven's chat shows a finished turn (ChatPanel ToolGroup /
// ToolItem / SubagentCard): consecutive calls fold into one outlined group,
// "명령 N개 · N 변경", opening to a line per call with its icon, name and what it
// was pointed at. A subagent delegation is its own card, not a line in a group.

export interface Tool {
  name: string
  detail: string
}

type IconName = keyof typeof Ionicons.glyphMap

// Same mapping as the desktop's TOOL_ICON, in Ionicons.
const ICON: Record<string, IconName> = {
  Read: 'document-text-outline',
  Edit: 'pencil-outline',
  Write: 'pencil-outline',
  MultiEdit: 'pencil-outline',
  NotebookEdit: 'pencil-outline',
  Bash: 'terminal-outline',
  BashOutput: 'terminal-outline',
  Grep: 'search-outline',
  Glob: 'folder-open-outline',
  LS: 'list-outline',
  WebFetch: 'globe-outline',
  WebSearch: 'globe-outline',
  TodoWrite: 'checkbox-outline'
}

const CHANGES = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit'])

export const isSubagent = (name: string): boolean => name === 'Agent' || name === 'Task'

function ToolItem({ t }: { t: Tool }): JSX.Element {
  return (
    <View style={s.item}>
      <Ionicons name={ICON[t.name] ?? 'construct-outline'} size={13} color={C.dim} />
      <Text style={s.name} numberOfLines={1}>
        {t.name}
      </Text>
      {!!t.detail && (
        <Text style={s.detail} numberOfLines={1} ellipsizeMode="middle">
          {t.detail}
        </Text>
      )}
    </View>
  )
}

// What a run of calls was, at a glance: a count per kind, most used first,
// in the words the tools go by ("Read 3 · Edit 2"), as the desktop's fold does.
function tally(tools: Tool[]): string {
  const by = new Map<string, number>()
  for (const t of tools) by.set(t.name, (by.get(t.name) ?? 0) + 1)
  return [...by]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([n, c]) => (c > 1 ? `${n} ${c}` : n))
    .join(' · ')
}

export function ToolGroup({ tools }: { tools: Tool[] }): JSX.Element {
  const [open, setOpen] = useState(false)
  // A single call needs no fold: it is its own line.
  if (tools.length === 1)
    return (
      <View style={[s.group, s.single]}>
        <ToolItem t={tools[0]} />
      </View>
    )
  return (
    <View style={s.group}>
      <Pressable style={s.head} onPress={() => setOpen((o) => !o)} hitSlop={4}>
        <Ionicons name="checkmark-circle-outline" size={14} color={C.dim} />
        <Text style={s.title} numberOfLines={1}>
          {tally(tools)}
        </Text>
        <Text style={s.n}>{tools.length}</Text>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={14} color={C.dim} />
      </Pressable>
      {open && (
        <View style={s.body}>
          {tools.map((t, i) => (
            <ToolItem key={i} t={t} />
          ))}
        </View>
      )}
    </View>
  )
}

export function SubagentCard({ task, kids }: { task: Tool; kids: Tool[] }): JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <View style={s.agent}>
      <Pressable style={s.head} onPress={() => setOpen((o) => !o)} disabled={!kids.length} hitSlop={4}>
        <Ionicons name="git-branch-outline" size={14} color={C.accent2} />
        <Text style={s.agentTitle}>서브에이전트</Text>
        <Text style={s.agentDesc} numberOfLines={1}>
          {task.detail}
        </Text>
        <Ionicons name="checkmark" size={13} color={C.dim} />
        {kids.length > 0 && <Text style={s.count}>{kids.length}</Text>}
        {kids.length > 0 && <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={14} color={C.dim} />}
      </Pressable>
      {open && (
        <View style={s.body}>
          {kids.map((t, i) => (
            <ToolItem key={i} t={t} />
          ))}
        </View>
      )}
    </View>
  )
}

const s = StyleSheet.create({
  // Finished work is quiet: a neutral outline, nothing coloured.
  group: {
    borderColor: C.edge,
    borderWidth: 1,
    borderRadius: RM,
    backgroundColor: C.bg2,
    overflow: 'hidden'
  },
  single: { paddingVertical: 8, paddingHorizontal: 10 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingVertical: 8, paddingHorizontal: 10 },
  title: { flex: 1, color: C.dim, fontSize: 13 },
  n: {
    color: C.dim,
    fontSize: 11,
    fontWeight: '600',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 999,
    backgroundColor: C.bg3,
    overflow: 'hidden',
    fontVariant: ['tabular-nums']
  },
  body: {
    gap: 7,
    paddingTop: 8,
    paddingBottom: 9,
    paddingHorizontal: 10,
    borderTopColor: C.hairline,
    borderTopWidth: 1
  },
  item: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  name: { color: C.fg, fontSize: 13, fontWeight: '500', flexShrink: 0 },
  detail: { flex: 1, color: C.dim, fontSize: 12, fontFamily: MONO },
  // A subagent is agent work: the violet, and only here.
  agent: {
    borderColor: C.accent2Border,
    borderWidth: 1,
    borderRadius: RM,
    backgroundColor: C.accent2Muted,
    overflow: 'hidden'
  },
  agentTitle: { color: C.accent2, fontSize: 13, fontWeight: '600' },
  agentDesc: { flex: 1, color: C.fg, fontSize: 13 },
  agentDone: { color: C.dim, fontSize: 12 },
  count: {
    color: C.accent2,
    fontSize: 11,
    paddingHorizontal: 6,
    borderRadius: 999,
    backgroundColor: C.accent2Muted,
    overflow: 'hidden'
  }
})
