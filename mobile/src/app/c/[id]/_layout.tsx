import { useCallback, useEffect, useRef, useState } from 'react'
import { Stack, useLocalSearchParams } from 'expo-router'
import { getComputer, type Computer } from '@/lib/computers'
import { useComputer } from '@/lib/useComputer'
import { ComputerProvider } from '@/lib/ComputerContext'
import { StyleSheet, Text, View } from 'react-native'
import { C, R } from '@/lib/theme'

// A paired computer: the link to it is opened here, once, and shared by the
// agent list and the chat screens below.
export default function ComputerLayout(): JSX.Element {
  const { id } = useLocalSearchParams<{ id: string }>()
  const [computer, setComputer] = useState<Computer | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    void getComputer(id).then(setComputer)
  }, [id])

  const notify = useCallback((title: string, body?: string) => {
    setToast(body ? `${title} · ${body}` : title)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setToast(null), 4000)
  }, [])
  const link = useComputer(computer, notify)

  return (
    <ComputerProvider value={{ computer, link, toast, notify }}>
      <View style={s.root}>
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: C.bg },
            headerTintColor: C.fg,
            headerTitleStyle: { fontSize: 17, fontWeight: '600' },
            headerBackButtonDisplayMode: 'minimal',
            headerShadowVisible: false,
            contentStyle: { backgroundColor: C.bg }
          }}
        >
          <Stack.Screen name="index" options={{ title: computer?.name ?? '' }} />
          <Stack.Screen name="chat" options={{ title: '' }} />
          <Stack.Screen name="jobs" options={{ title: '예약 작업' }} />
          <Stack.Screen name="job-new" options={{ title: '새 예약 작업' }} />
          <Stack.Screen name="terms" options={{ title: '터미널' }} />
          <Stack.Screen name="term" options={{ title: '' }} />
        </Stack>
        {/* Over every screen of this computer, so a chat's errors show too. */}
        {toast && (
          <View style={s.toast} pointerEvents="none">
            <Text style={s.toastText} numberOfLines={3}>
              {toast}
            </Text>
          </View>
        )}
      </View>
    </ComputerProvider>
  )
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  toast: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 104,
    backgroundColor: C.bg3,
    borderColor: C.edgeStrong,
    borderWidth: 1,
    borderRadius: R,
    paddingVertical: 12,
    paddingHorizontal: 14,
    shadowColor: '#000',
    shadowOpacity: 0.4,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8
  },
  toastText: { color: C.fg, fontSize: 14, lineHeight: 20 }
})
