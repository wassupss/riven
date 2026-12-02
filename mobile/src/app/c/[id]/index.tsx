import { useCallback, useMemo } from 'react'
import { Alert, Pressable, SectionList, StyleSheet, Text, View } from 'react-native'
import { Stack, router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import type { RemoteAgent } from '@riven/remote'
import { UsageCard } from '@/components/UsageCard'
import { forgetComputer } from '@/lib/computers'
import { useComputerCtx } from '@/lib/ComputerContext'
import { Banner, Button, Empty, Group, Row, SectionLabel, Status } from '@/components/ui'
import { C, GUTTER, RL } from '@/lib/theme'
import { STATUS } from '@/lib/status'

// One computer: its agents by workspace and the questions they are waiting on.
// A chat agent opens its own message screen.

export default function ComputerScreen(): JSX.Element {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { computer, link } = useComputerCtx()

  const sections = useMemo(() => {
    const by = new Map<string, RemoteAgent[]>()
    for (const a of link.agents) by.set(a.workspace, [...(by.get(a.workspace) ?? []), a])
    return [...by].map(([title, data]) => ({ title, data }))
  }, [link.agents])

  // Usage is asked for when this screen shows and when the computer comes
  // online; it is not polled, so the screen costs the computer nothing idle.
  const { loadUsage, deskOnline } = link
  useFocusEffect(
    useCallback(() => {
      if (deskOnline) loadUsage()
    }, [deskOnline, loadUsage])
  )

  const unpair = (): void =>
    Alert.alert('연결 해제', `이 휴대폰에서 ${computer?.name ?? '컴퓨터'} 연결 정보를 지울까요?`, [
      { text: '취소', style: 'cancel' },
      {
        text: '해제',
        style: 'destructive',
        onPress: () => void forgetComputer(id).then(() => router.dismissTo('/'))
      }
    ])

  const banner =
    link.state === 'revoked'
      ? '컴퓨터에서 이 휴대폰의 연결을 해제했어요.'
      : link.state === 'relay-error'
        ? '중계 서버에 연결하지 못했어요. 재시도 중…'
        : link.state === 'online' && !link.deskOnline
          ? '컴퓨터의 riven이 꺼져 있거나 잠들어 있어요.'
          : null

  const conn = link.deskOnline
    ? { color: C.ok, label: '연결됨' }
    : link.state === 'connecting'
      ? { color: C.dim, label: '연결 중…' }
      : { color: C.bad, label: '응답 없음' }

  return (
    <View style={s.screen}>
      <Stack.Screen
        options={{
          // The first screen of this nested stack: the way back to the computer
          // list has to be provided here.
          headerLeft: () => (
            <Pressable onPress={() => router.dismissTo('/')} hitSlop={12} style={s.back}>
              <Ionicons name="chevron-back" size={24} color={C.fg} />
            </Pressable>
          ),
          headerRight: () => (
            <Pressable onPress={unpair} hitSlop={10}>
              <Text style={s.headerAction}>연결 해제</Text>
            </Pressable>
          )
        }}
      />
      <SectionList
        sections={sections}
        keyExtractor={(a) => a.id}
        contentContainerStyle={s.list}
        stickySectionHeadersEnabled={false}
        ListHeaderComponent={
          <View style={s.head}>
            <View style={s.conn}>
              <Status color={conn.color} label={conn.label} />
            </View>
            {banner && (
              <Banner icon="cloud-offline-outline" color={link.state === 'revoked' ? C.bad : C.warn}>
                {banner}
              </Banner>
            )}

            {/* What is waiting on the person comes first, and is the one thing
                on this screen drawn in the accent. */}
            {link.asks.map((q) => (
              <View key={q.id} style={s.ask}>
                <View style={s.askHead}>
                  <Ionicons name="help-circle" size={16} color={C.accent} />
                  <Text style={s.askWho} numberOfLines={1}>
                    {q.title ? `${q.title}의 질문` : '질문'}
                  </Text>
                </View>
                <Text style={s.question}>{q.question}</Text>
                <View style={s.opts}>
                  {q.options.map((o, i) => (
                    <Button
                      key={o}
                      compact
                      kind={i === 0 ? 'primary' : 'quiet'}
                      label={o}
                      onPress={() => link.answer(q.id, o)}
                    />
                  ))}
                </View>
              </View>
            ))}

            <UsageCard usage={link.usage} online={link.deskOnline} onRefresh={link.loadUsage} />
            <Group>
              <Row
                icon="calendar-outline"
                title="예약 작업"
                chevron
                onPress={() => router.push({ pathname: '/c/[id]/jobs', params: { id } })}
              />
              <Row
                icon="terminal-outline"
                title="터미널"
                chevron
                onPress={() => router.push({ pathname: '/c/[id]/terms', params: { id } })}
              />
            </Group>
            {sections.length === 0 && link.deskOnline && (
              <Empty icon="chatbubbles-outline" text="열려 있는 에이전트가 없어요." />
            )}
          </View>
        }
        renderSectionHeader={({ section }) => <SectionLabel>{section.title}</SectionLabel>}
        renderItem={({ item, index, section }) => {
          const st = STATUS[item.status] ?? STATUS.idle
          const first = index === 0
          const last = index === section.data.length - 1
          return (
            <Pressable
              style={({ pressed }) => [
                s.agent,
                first && s.agentFirst,
                last && s.agentLast,
                !first && s.agentDivide,
                pressed && s.pressed,
                !item.canSend && s.agentOff
              ]}
              disabled={!item.canSend}
              onPress={() =>
                router.push({
                  pathname: '/c/[id]/chat',
                  params: { id, key: item.id }
                })
              }
            >
              <Ionicons
                name={item.kind === 'chat' ? 'chatbubble-outline' : 'terminal-outline'}
                size={16}
                color={C.dim}
              />
              <Text style={s.agentTitle} numberOfLines={1}>
                {item.title}
              </Text>
              {!!item.work && (
                <View style={s.work}>
                  <Ionicons name="layers-outline" size={11} color={C.accent2} />
                  <Text style={s.workText}>{item.work}</Text>
                </View>
              )}
              <Status color={st.color} label={item.status === 'idle' ? undefined : st.label} />
              {item.canSend && <Ionicons name="chevron-forward" size={16} color={C.dim} />}
            </Pressable>
          )
        }}
      />
    </View>
  )
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  back: { paddingRight: 8 },
  headerAction: { color: C.dim, fontSize: 15 },
  list: { paddingHorizontal: GUTTER, paddingBottom: 32 },
  head: { gap: 12 },
  conn: { paddingHorizontal: 4, paddingTop: 2 },
  ask: {
    backgroundColor: C.accentMuted,
    borderColor: C.accentBorder,
    borderWidth: 1,
    borderRadius: RL,
    padding: 14,
    gap: 10
  },
  askHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  askWho: { flex: 1, color: C.accent, fontSize: 12.5, fontWeight: '600' },
  question: { color: C.fg, fontSize: 15, lineHeight: 22 },
  opts: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 },
  // A workspace's agents are one block, like Group, drawn row by row because
  // SectionList renders them one at a time.
  agent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 52,
    backgroundColor: C.bg2,
    borderColor: C.edge,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    paddingVertical: 12,
    paddingHorizontal: 14
  },
  agentFirst: { borderTopWidth: 1, borderTopLeftRadius: RL, borderTopRightRadius: RL },
  agentLast: { borderBottomWidth: 1, borderBottomLeftRadius: RL, borderBottomRightRadius: RL },
  agentDivide: { borderTopWidth: 1, borderTopColor: C.hairline },
  pressed: { backgroundColor: C.bg3 },
  agentOff: { opacity: 0.55 },
  agentTitle: { flex: 1, color: C.fg, fontSize: 15.5 },
  work: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: C.accent2Muted,
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2
  },
  workText: { color: C.accent2, fontSize: 11, fontWeight: '600' }
})
