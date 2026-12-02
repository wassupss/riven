import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Stack, useLocalSearchParams } from 'expo-router'
import { useHeaderHeight } from 'expo-router/react-navigation'
import { Ionicons } from '@expo/vector-icons'
import type { Choice } from '@riven/remote'
import { useComputerCtx } from '@/lib/ComputerContext'
import Markdown from '@/components/Markdown'
import Sheet from '@/components/Sheet'
import { isSubagent, SubagentCard, ToolGroup, type Tool } from '@/components/ToolGroup'
import WorkStrip from '@/components/WorkStrip'
import { reason } from '@/lib/reason'
import type { LogLine } from '@/lib/useComputer'
import { C, R, RL } from '@/lib/theme'

// Messages to one chat agent, and its replies. A screen of its own rather than
// a Modal: an Android Modal is a separate window that the edge-to-edge layout
// and the safe-area insets do not line up with, which left a band of empty
// space under the composer.

export default function Chat(): JSX.Element {
  const { key } = useLocalSearchParams<{ key: string }>()
  const { link, notify } = useComputerCtx()
  const insets = useSafeAreaInsets()
  const headerHeight = useHeaderHeight()
  const [text, setText] = useState('')
  const [picking, setPicking] = useState<'model' | 'mode' | null>(null)
  const scroll = useRef<ScrollView>(null)
  // Follow the newest message unless the reader scrolled up. It used to jump
  // to the bottom on every change, pulling the page away from what was being
  // read each time the agent wrote a line.
  const follow = useRef(true)
  const [away, setAway] = useState(false)
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>): void => {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent
    const atEnd = contentOffset.y + layoutMeasurement.height >= contentSize.height - 40
    follow.current = atEnd
    setAway(!atEnd)
  }
  const toEnd = (animated: boolean): void => {
    follow.current = true
    setAway(false)
    scroll.current?.scrollToEnd({ animated })
  }
  const agent = link.agents.find((a) => a.id === key)
  const lines = link.logs[key] ?? []
  const info = link.chatInfo[key]
  const busy = agent?.status === 'busy' || lines.some((l) => l.who === 'wait')
  const raw = link.logs[key]
  const blocks = useMemo(() => toBlocks(raw ?? []), [raw])

  // The conversation so far comes from the computer each time the chat is
  // opened (and again once the link is up, if it was not yet).
  useEffect(() => {
    if (!link.deskOnline) return
    link.loadHistory(key)
    link.loadChatInfo(key)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, link.deskOnline])

  // While this chat is on screen the computer keeps its running work current.
  useEffect(() => {
    link.watch(key)
    return () => link.watch(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  // A change made here is the same one the chat's own picker makes on the
  // computer; the computer says if it could not (the chat was closed there).
  const apply = (what: 'model' | 'mode', value: string): void => {
    void (what === 'model' ? link.setModel(key, value) : link.setMode(key, value)).then((a) => {
      if (!a.ok) notify(what === 'model' ? '모델을 바꾸지 못했어요' : '권한 모드를 바꾸지 못했어요', reason(a.error))
    })
  }
  const stop = (): void => {
    void link.stop(key).then((a) => {
      if (!a.ok) notify('중지하지 못했어요', reason(a.error))
    })
  }

  const submit = (): void => {
    const t = text.trim()
    if (!t) return
    link.send(key, t)
    setText('')
    toEnd(true)
  }

  return (
    <KeyboardAvoidingView
      style={s.screen}
      behavior="padding"
      // The header sits above this view; without its height the keyboard
      // would cover the bottom of the composer.
      keyboardVerticalOffset={headerHeight}
    >
      <Stack.Screen options={{ title: agent?.title ?? '' }} />
      <View style={s.bar}>
        <Pressable style={[s.chip, !info && s.off]} disabled={!info} onPress={() => setPicking('model')}>
          <Text style={s.chipText} numberOfLines={1}>
            {info ? labelOf(info.models, info.model) : '모델'}
          </Text>
          <Ionicons name="chevron-down" size={12} color={C.dim} />
        </Pressable>
        <Pressable style={[s.chip, !info && s.off]} disabled={!info} onPress={() => setPicking('mode')}>
          <Ionicons name="shield-checkmark-outline" size={13} color={C.dim} />
          <Text style={s.chipText} numberOfLines={1}>
            {info ? labelOf(info.modes, info.mode) : '권한'}
          </Text>
          <Ionicons name="chevron-down" size={12} color={C.dim} />
        </Pressable>
      </View>
      <View style={s.flex}>
        <ScrollView
          ref={scroll}
          style={s.flex}
          contentContainerStyle={s.log}
          keyboardDismissMode="interactive"
          onScroll={onScroll}
          scrollEventThrottle={100}
          onContentSizeChange={() => {
            // Not animated: a scroll event from the middle of an animation
            // would read as "the reader left the bottom" and stop the follow.
            if (follow.current) scroll.current?.scrollToEnd({ animated: false })
          }}
        >
          {lines.length === 0 && (
            <Text style={s.empty}>{link.loaded[key] ? '아직 대화가 없어요.' : '대화를 불러오는 중…'}</Text>
          )}
          {blocks.map((b, i) =>
            b.k === 'turn' ? (
              // The agent's turn, laid out like riven's chat: full width, rendered,
              // its tool calls folded where they happened.
              <View key={i} style={s.reply}>
                {b.parts.map((p, j) =>
                  p.k === 'text' ? (
                    <Markdown key={j} text={p.text} />
                  ) : p.k === 'agent' ? (
                    <SubagentCard key={j} task={p.task} kids={[]} />
                  ) : (
                    <ToolGroup key={j} tools={p.tools} />
                  )
                )}
              </View>
            ) : b.line.who === 'wait' ? (
              <View key={i} style={s.wait}>
                <ActivityIndicator size="small" color={C.dim} />
                <Text style={s.waitText}>답변을 기다리는 중…</Text>
              </View>
            ) : b.line.who === 'error' ? (
              <View key={i} style={s.error}>
                <Ionicons name="alert-circle-outline" size={16} color={C.bad} />
                <Text style={s.errorText} selectable>
                  {b.line.text}
                </Text>
              </View>
            ) : (
              <View key={i} style={[s.bubble, b.line.who === 'me' ? s.me : s.it]}>
                <Text style={s.bubbleText} selectable>
                  {b.line.text}
                </Text>
              </View>
            )
          )}
        </ScrollView>
        {away && (
          <Pressable style={s.jump} onPress={() => toEnd(true)} hitSlop={8}>
            <Ionicons name="arrow-down" size={18} color={C.fg} />
          </Pressable>
        )}
      </View>
      <WorkStrip work={link.work[key]} />
      <View style={[s.composer, { paddingBottom: Math.max(insets.bottom, 10) }]}>
        <View style={s.field}>
          <TextInput
            style={s.input}
            value={text}
            onChangeText={setText}
            placeholder="에이전트에게 보낼 메시지"
            placeholderTextColor={C.dim}
            multiline
          />
          {/* One round button, as on the computer: it sends, and while the
              agent is working with nothing typed, it stops. */}
          {busy && !text.trim() ? (
            <Pressable style={[s.round, s.stop]} onPress={stop} hitSlop={6} accessibilityLabel="중지">
              <Ionicons name="stop" size={14} color={C.bad} />
            </Pressable>
          ) : (
            <Pressable
              style={[s.round, s.send, !text.trim() && s.sendOff]}
              disabled={!text.trim()}
              onPress={submit}
              hitSlop={6}
              accessibilityLabel="보내기"
            >
              <Ionicons name="arrow-up" size={18} color={text.trim() ? C.onPrimary : C.dim} />
            </Pressable>
          )}
        </View>
      </View>
      {picking && info && (
        <Sheet
          title={picking === 'model' ? '모델' : '권한 모드'}
          options={picking === 'model' ? info.models : info.modes}
          value={picking === 'model' ? info.model : info.mode}
          onPick={(v) => apply(picking, v)}
          onClose={() => setPicking(null)}
        />
      )}
    </KeyboardAvoidingView>
  )
}

type Part = { k: 'text'; text: string } | { k: 'tools'; tools: Tool[] } | { k: 'agent'; task: Tool }
type Block = { k: 'turn'; parts: Part[] } | { k: 'line'; line: LogLine }

// The transcript keeps each step of a turn as its own message (a run of text,
// one tool call). riven's chat shows them as one turn, the calls between two
// runs of text folded into one group, so the lines are put back together the
// same way here.
function toBlocks(lines: LogLine[]): Block[] {
  const out: Block[] = []
  for (const l of lines) {
    if (l.who !== 'agent') {
      out.push({ k: 'line', line: l })
      continue
    }
    let turn = out[out.length - 1]
    if (turn?.k !== 'turn') {
      turn = { k: 'turn', parts: [] }
      out.push(turn)
    }
    const parts = turn.parts
    if (l.text.trim()) parts.push({ k: 'text', text: l.text })
    // The calls themselves, or (from an older computer) only how many.
    const calls = l.toolList?.length
      ? [...l.toolList, ...more(l.tools ?? 0, l.toolList.length)]
      : more(l.tools ?? 0, 0)
    for (const t of calls) {
      const last = parts[parts.length - 1]
      if (isSubagent(t.name)) parts.push({ k: 'agent', task: t })
      else if (last?.k === 'tools') last.tools.push(t)
      else parts.push({ k: 'tools', tools: [t] })
    }
  }
  return out
}

// Calls counted but not listed: still counted in the group's "명령 N개".
const more = (count: number, listed: number): Tool[] =>
  Array.from({ length: Math.max(0, count - listed) }, () => ({ name: '…', detail: '' }))

const labelOf = (list: Choice[], value: string): string => list.find((x) => x.value === value)?.label ?? value

const s = StyleSheet.create({
  flex: { flex: 1 },
  screen: { flex: 1, backgroundColor: C.bg },
  log: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 18, gap: 14 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingBottom: 10,
    borderBottomColor: C.hairline,
    borderBottomWidth: 1
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    maxWidth: '48%',
    height: 32,
    backgroundColor: C.bg3,
    borderColor: C.edge,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12
  },
  off: { opacity: 0.5 },
  chipText: { color: C.fg, fontSize: 13, flexShrink: 1 },
  empty: { color: C.dim, fontSize: 14, textAlign: 'center', marginTop: 24 },
  // What you said: a quiet raised bubble on the right. The agent's reply has no
  // bubble at all; it is the page.
  bubble: { borderRadius: RL, paddingVertical: 9, paddingHorizontal: 13, maxWidth: '86%' },
  me: {
    alignSelf: 'flex-end',
    backgroundColor: C.bg3,
    borderColor: C.edge,
    borderWidth: 1,
    borderBottomRightRadius: 4
  },
  it: { alignSelf: 'flex-start', backgroundColor: C.bg2 },
  bubbleText: { color: C.fg, fontSize: 15, lineHeight: 22 },
  reply: { alignSelf: 'stretch', gap: 8 },
  wait: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 2 },
  waitText: { color: C.dim, fontSize: 14 },
  error: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: 12,
    borderRadius: R,
    borderColor: 'rgba(229,83,75,0.4)',
    borderWidth: 1,
    backgroundColor: 'rgba(229,83,75,0.08)'
  },
  errorText: { flex: 1, color: C.fg, fontSize: 14, lineHeight: 20 },
  jump: {
    position: 'absolute',
    right: 14,
    bottom: 12,
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.bg3,
    borderColor: C.edgeStrong,
    borderWidth: 1,
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 1 },
    elevation: 4
  },
  composer: { paddingHorizontal: 12, paddingTop: 8, backgroundColor: C.bg },
  // The message box and its button are one control.
  field: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 6,
    backgroundColor: C.bg2,
    borderColor: C.edgeStrong,
    borderWidth: 1,
    borderRadius: 22,
    paddingLeft: 14,
    paddingRight: 6,
    paddingVertical: 6
  },
  input: {
    flex: 1,
    minHeight: 32,
    maxHeight: 140,
    color: C.fg,
    paddingTop: 6,
    paddingBottom: 6,
    fontSize: 15.5,
    lineHeight: 20
  },
  round: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  send: { backgroundColor: C.primary },
  sendOff: { backgroundColor: C.bg3 },
  stop: { backgroundColor: 'rgba(229,83,75,0.12)', borderColor: 'rgba(229,83,75,0.45)', borderWidth: 1 }
})
