import { useCallback, useState } from 'react'
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Ionicons } from '@expo/vector-icons'
import { router, useFocusEffect } from 'expo-router'
import { listComputers, type Computer } from '@/lib/computers'
import { signOut, useUser } from '@/lib/auth'
import { Button, Empty, Group, Row, SectionLabel } from '@/components/ui'
import { C, GUTTER } from '@/lib/theme'

// The computers this phone is paired with.
export default function Home(): JSX.Element {
  const [list, setList] = useState<Computer[] | null>(null)
  const { user } = useUser()
  const insets = useSafeAreaInsets()
  const account = (user?.user_metadata?.user_name as string | undefined) ?? user?.email ?? ''

  const leave = (): void =>
    Alert.alert('로그아웃', '로그아웃하면 다시 로그인할 때까지 컴퓨터에 연결할 수 없어요.', [
      { text: '취소', style: 'cancel' },
      {
        text: '로그아웃',
        style: 'destructive',
        onPress: () => void signOut()
      }
    ])

  useFocusEffect(
    useCallback(() => {
      void listComputers().then(setList)
    }, [])
  )

  if (list === null) return <View style={s.screen} />

  return (
    <View style={[s.screen, { paddingBottom: Math.max(insets.bottom, 12) }]}>
      {list.length === 0 ? (
        <View style={s.fill}>
          <Empty
            icon="qr-code-outline"
            title="연결된 컴퓨터가 없어요"
            text="컴퓨터의 riven에서 설정 › 원격 제어 › 휴대폰 추가를 누르고, 나오는 QR 코드를 찍어주세요."
          />
        </View>
      ) : (
        <ScrollView style={s.scroll} contentContainerStyle={s.list}>
          <SectionLabel style={s.first}>내 컴퓨터</SectionLabel>
          <Group>
            {list.map((item) => (
              <Row
                key={item.id}
                icon="desktop-outline"
                title={item.name}
                sub={`${since(item.pairedAt)} 연결`}
                chevron
                onPress={() => router.push({ pathname: '/c/[id]', params: { id: item.id } })}
              />
            ))}
          </Group>
        </ScrollView>
      )}
      <Button label="컴퓨터 추가" icon="qr-code-outline" onPress={() => router.push('/pair')} />
      <View style={s.account}>
        <Ionicons name="logo-github" size={15} color={C.dim} />
        <Text style={s.accountText} numberOfLines={1}>
          {account}
        </Text>
        <Pressable onPress={leave} hitSlop={10}>
          <Text style={s.signOut}>로그아웃</Text>
        </Pressable>
      </View>
    </View>
  )
}

// When a computer was paired, the way a person would say it.
function since(at: number): string {
  const days = Math.floor((Date.now() - at) / 86400000)
  if (days <= 0) return '오늘'
  if (days === 1) return '어제'
  if (days < 30) return `${days}일 전`
  return new Date(at).toLocaleDateString()
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg, paddingHorizontal: GUTTER, paddingTop: 4 },
  fill: { flex: 1, justifyContent: 'center' },
  scroll: { flex: 1 },
  list: { paddingBottom: 16 },
  first: { marginTop: 8 },
  account: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 14, paddingBottom: 2, paddingHorizontal: 4 },
  accountText: { flex: 1, color: C.dim, fontSize: 13 },
  signOut: { color: C.dim, fontSize: 13, fontWeight: '500' }
})
