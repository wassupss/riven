import { useState, type ReactNode } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { signIn, useUser } from '@/lib/auth'
import { useAppLock } from '@/lib/appLock'
import { configured } from '@/lib/supabase'
import { Button, Empty } from '@/components/ui'
import { C } from '@/lib/theme'

// Nothing of the app shows until both are true: the phone's owner unlocked it,
// and it is signed in to a riven account. The account is what the relay checks
// before it lets this phone near a computer's channel.

export default function Gate({ children }: { children: ReactNode }): JSX.Element {
  const lock = useAppLock()
  const { ready, user } = useUser()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (lock.locked)
    return (
      <View style={s.center}>
        <Empty icon="lock-closed-outline" title="잠겨 있어요" />
        <Button label="잠금 해제" onPress={lock.unlock} style={s.wide} />
      </View>
    )

  if (!ready) return <View style={s.center} />

  if (!user) {
    const go = (): void => {
      setBusy(true)
      setError(null)
      void signIn().then((r) => {
        setBusy(false)
        if (!r.ok && r.error) setError(r.error)
      })
    }
    return (
      <View style={s.center}>
        <Text style={s.brand}>riven</Text>
        <Text style={s.tag}>원격</Text>
        <Text style={s.text}>
          컴퓨터의 riven에 로그인한 것과 같은 계정으로 로그인해 주세요. 그 계정의 컴퓨터에만 연결돼요.
        </Text>
        {!configured ? (
          <Text style={s.error}>이 빌드에는 서버 설정이 없어요.</Text>
        ) : (
          <Button label="GitHub으로 계속하기" icon="logo-github" busy={busy} onPress={go} style={s.wide} />
        )}
        {!!error && <Text style={s.error}>{error}</Text>}
      </View>
    )
  }

  return <>{children}</>
}

const s = StyleSheet.create({
  center: {
    flex: 1,
    backgroundColor: C.bg,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
    gap: 12
  },
  brand: { color: C.fg, fontSize: 34, fontWeight: '700', letterSpacing: -0.5 },
  tag: { color: C.dim, fontSize: 13, fontWeight: '600', letterSpacing: 2, marginTop: -8, marginBottom: 14 },
  text: { color: C.dim, fontSize: 15, textAlign: 'center', lineHeight: 22, marginBottom: 10 },
  error: { color: C.bad, fontSize: 14, textAlign: 'center' },
  wide: { alignSelf: 'stretch' }
})
