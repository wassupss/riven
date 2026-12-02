import { useEffect, useRef, useState } from 'react'
import {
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
import { TERM_LINE_MAX, cleanTermLine, type TermGone, type TermKey } from '@riven/remote'
import { useComputerCtx } from '@/lib/ComputerContext'
import { reason } from '@/lib/reason'
import { Banner } from '@/components/ui'
import { C, MONO, RM } from '@/lib/theme'

// One of the computer's terminals, read only unless the computer allows more:
// the last lines of its screen (secrets already hidden by the computer), kept
// current while this is open. When the computer allows this phone to type,
// a bar below offers one line of prompt text and the keys a CLI's prompt
// asks for. There is no way to send anything else, Ctrl+C included.

const GONE: Record<TermGone, string> = {
  'not-shared': '컴퓨터에서 이 터미널을 휴대폰에 보이지 않게 했거나, 에이전트가 종료됐어요.',
  'no-access': "이 휴대폰의 '터미널 보기'가 컴퓨터 설정에서 꺼져 있어요.",
  closed: '컴퓨터에서 이 터미널이 닫혔어요.',
  stopped: '컴퓨터에서 원격 터미널 접근을 모두 중지했어요.'
}

const KEYS: Array<{ key: TermKey; label?: string; icon?: keyof typeof Ionicons.glyphMap }> = [
  { key: 'up', icon: 'arrow-up' },
  { key: 'down', icon: 'arrow-down' },
  { key: 'enter', label: 'Enter' },
  { key: 'esc', label: 'Esc' },
  ...(['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const).map((k) => ({ key: k }))
]

export default function Term(): JSX.Element {
  const { key } = useLocalSearchParams<{ key: string }>()
  const { link, notify } = useComputerCtx()
  const insets = useSafeAreaInsets()
  const headerHeight = useHeaderHeight()
  const scroll = useRef<ScrollView>(null)
  // Follow the bottom unless the user scrolled up to read.
  const follow = useRef(true)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const term = link.terms?.terms.find((t) => t.id === key)
  const screen = link.termScreens[key]
  const gone = link.termGone[key]
  const canInput = !!screen?.canInput && !gone

  // While this screen is open the computer sends the terminal's text.
  useEffect(() => {
    link.watchTerm(key)
    return () => link.watchTerm(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>): void => {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent
    follow.current = contentOffset.y + layoutMeasurement.height >= contentSize.height - 24
  }

  const run = (input: Parameters<typeof link.termInput>[1]): void => {
    setSending(true)
    void link.termInput(key, input).then((a) => {
      setSending(false)
      if (!a.ok) notify('보내지 못했어요', reason(a.error))
    })
  }

  const submit = (): void => {
    const line = cleanTermLine(text)
    if (!line) return
    run({ kind: 'line', text: line.slice(0, TERM_LINE_MAX) })
    setText('')
    follow.current = true
  }

  return (
    <KeyboardAvoidingView style={s.screen} behavior="padding" keyboardVerticalOffset={headerHeight}>
      <Stack.Screen options={{ title: term?.title ?? '터미널' }} />
      {gone && (
        <View style={s.banner}>
          <Banner icon="eye-off-outline">{GONE[gone] ?? gone}</Banner>
        </View>
      )}
      {!gone && screen && !screen.canInput && (
        <View style={s.readonly}>
          <Ionicons name="eye-outline" size={13} color={C.dim} />
          <Text style={s.readonlyText}>보기 전용</Text>
        </View>
      )}
      <ScrollView
        ref={scroll}
        style={s.flex}
        contentContainerStyle={s.body}
        onScroll={onScroll}
        scrollEventThrottle={100}
        onContentSizeChange={() => {
          if (follow.current) scroll.current?.scrollToEnd({ animated: false })
        }}
      >
        {screen ? (
          // Plain text only: nothing on the screen is turned into a link or markup.
          <Text style={s.mono} selectable>
            {screen.text}
          </Text>
        ) : (
          !gone && <Text style={s.empty}>{link.deskOnline ? '화면을 불러오는 중…' : '컴퓨터가 응답하지 않아요.'}</Text>
        )}
      </ScrollView>
      {canInput && (
        <View style={[s.inputBar, { paddingBottom: Math.max(insets.bottom, 10) }]}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.keys}>
            {KEYS.map((k) => (
              <Pressable key={k.key} style={s.key} disabled={sending} onPress={() => run({ kind: 'key', key: k.key })}>
                {k.icon ? (
                  <Ionicons name={k.icon} size={15} color={C.fg} />
                ) : (
                  <Text style={s.keyText}>{k.label ?? k.key}</Text>
                )}
              </Pressable>
            ))}
          </ScrollView>
          <View style={s.composer}>
            <View style={s.field}>
              <TextInput
                style={s.input}
                value={text}
                onChangeText={setText}
                placeholder="에이전트에게 보낼 한 줄"
                placeholderTextColor={C.dim}
                maxLength={TERM_LINE_MAX}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="send"
                onSubmitEditing={submit}
                submitBehavior="submit"
              />
              <Pressable
                style={[s.round, cleanTermLine(text) && !sending ? s.send : s.sendOff]}
                disabled={!cleanTermLine(text) || sending}
                onPress={submit}
                hitSlop={6}
                accessibilityLabel="보내기"
              >
                <Ionicons name="return-down-back" size={16} color={cleanTermLine(text) && !sending ? C.onPrimary : C.dim} />
              </Pressable>
            </View>
          </View>
        </View>
      )}
    </KeyboardAvoidingView>
  )
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  screen: { flex: 1, backgroundColor: C.well },
  body: { padding: 12 },
  mono: { color: C.fg, fontFamily: MONO, fontSize: 11.5, lineHeight: 16 },
  empty: { color: C.dim, fontSize: 14, textAlign: 'center', marginTop: 24 },
  banner: { marginHorizontal: 12, marginBottom: 6 },
  readonly: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingBottom: 8,
    backgroundColor: C.bg
  },
  readonlyText: { color: C.dim, fontSize: 12.5 },
  inputBar: {
    borderTopColor: C.hairline,
    borderTopWidth: 1,
    paddingTop: 10,
    gap: 10,
    backgroundColor: C.bg
  },
  keys: { gap: 6, paddingHorizontal: 12 },
  key: {
    minWidth: 40,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.bg3,
    borderColor: C.edge,
    borderWidth: 1,
    borderBottomColor: C.edgeStrong,
    borderRadius: RM,
    paddingHorizontal: 11
  },
  keyText: { color: C.fg, fontSize: 14, fontFamily: MONO },
  composer: { paddingHorizontal: 12 },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: C.bg2,
    borderColor: C.edgeStrong,
    borderWidth: 1,
    borderRadius: 22,
    paddingLeft: 14,
    paddingRight: 6,
    paddingVertical: 6
  },
  input: { flex: 1, minHeight: 32, color: C.fg, paddingVertical: 4, fontSize: 15, fontFamily: MONO },
  round: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  send: { backgroundColor: C.primary },
  sendOff: { backgroundColor: C.bg3 }
})
