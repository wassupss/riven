import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'
import { CameraView, useCameraPermissions } from 'expo-camera'
import { router, useLocalSearchParams } from 'expo-router'
import { OFFER_SCHEME, parseOffer, type PairingOffer } from '@riven/remote'
import { pair } from '@/lib/pairing'
import { useUser } from '@/lib/auth'
import { Button, Empty } from '@/components/ui'
import { C, R, RL } from '@/lib/theme'

// Scan the computer's QR code (or arrive here from it: the system camera opens
// rivenremote://pair?o=…), ask to pair, and wait for the user to approve it on
// the computer.

type Step = { k: 'scan' } | { k: 'sending' } | { k: 'waiting'; name: string } | { k: 'failed'; text: string }

export default function Pair(): JSX.Element {
  const params = useLocalSearchParams<{ o?: string }>()
  const { user } = useUser()
  const [permission, requestPermission] = useCameraPermissions()
  const [step, setStep] = useState<Step>({ k: 'scan' })
  const busy = useRef(false)
  const cancelRef = useRef<() => void>(() => {})

  const start = (offer: PairingOffer): void => {
    if (busy.current || !user) return
    busy.current = true
    setStep({ k: 'sending' })
    const p = pair(offer, user.id, () => setStep({ k: 'waiting', name: offer.name }))
    cancelRef.current = p.cancel
    void p.done.then((o) => {
      busy.current = false
      if (o.ok) router.replace({ pathname: '/c/[id]', params: { id: o.computer.id } })
      else
        setStep({
          k: 'failed',
          text:
            o.reason === 'denied'
              ? '컴퓨터에서 연결을 거절했어요.'
              : o.reason === 'account'
                ? '컴퓨터의 riven과 다른 계정으로 로그인되어 있어요. 같은 계정으로 로그인해 주세요.'
                : o.reason === 'relay'
                  ? '중계 서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.'
                  : '시간 안에 승인되지 않았어요. 컴퓨터에서 QR을 새로 띄워 다시 시도해 주세요.'
        })
    })
  }

  // Opened from the QR by the system camera: the offer is already here.
  useEffect(() => {
    if (!params.o || !user) return
    const offer = parseOffer(params.o)
    if (offer) start(offer)
    else setStep({ k: 'failed', text: '올바른 riven QR 코드가 아니에요.' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.o, user])

  useEffect(() => () => cancelRef.current(), [])

  if (step.k === 'sending' || step.k === 'waiting')
    return (
      <View style={s.center}>
        <ActivityIndicator color={C.fg} size="large" />
        <Text style={s.title}>{step.k === 'sending' ? '연결 요청 중…' : '컴퓨터에서 승인해 주세요'}</Text>
        {step.k === 'waiting' && (
          <Text style={s.text}>{step.name ? `${step.name}의 ` : ''}riven 화면에 뜬 "허용"을 누르면 연결돼요.</Text>
        )}
      </View>
    )

  if (step.k === 'failed')
    return (
      <View style={s.center}>
        <Empty icon="alert-circle-outline" title="연결하지 못했어요" text={step.text} />
        <Button label="다시 찍기" onPress={() => setStep({ k: 'scan' })} style={s.wide} />
      </View>
    )

  if (!permission) return <View style={s.screen} />
  if (!permission.granted)
    return (
      <View style={s.center}>
        <Empty icon="camera-outline" title="카메라 권한이 필요해요" text="컴퓨터에 뜬 QR 코드를 찍어 연결해요." />
        <Button label="권한 허용" onPress={requestPermission} style={s.wide} />
      </View>
    )

  return (
    <View style={s.screen}>
      <CameraView
        style={StyleSheet.absoluteFill}
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onBarcodeScanned={({ data }) => {
          if (busy.current || !data.startsWith(OFFER_SCHEME)) return
          const offer = parseOffer(data)
          if (offer) start(offer)
        }}
      />
      {/* Where to hold the code: four corners, nothing that hides the picture. */}
      <View style={s.frame} pointerEvents="none">
        <View style={[s.corner, s.tl]} />
        <View style={[s.corner, s.tr]} />
        <View style={[s.corner, s.bl]} />
        <View style={[s.corner, s.br]} />
      </View>
      <View style={s.hint}>
        <Text style={s.hintText}>riven 설정 › 원격 제어의 QR 코드를 비춰주세요</Text>
      </View>
    </View>
  )
}

const CORNER = 26
const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#000' },
  center: {
    flex: 1,
    backgroundColor: C.bg,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
    gap: 12
  },
  title: { color: C.fg, fontSize: 17, fontWeight: '600', textAlign: 'center', marginTop: 8 },
  text: { color: C.dim, fontSize: 15, textAlign: 'center', lineHeight: 22 },
  wide: { alignSelf: 'stretch' },
  frame: { position: 'absolute', top: '26%', alignSelf: 'center', width: 232, height: 232 },
  corner: { position: 'absolute', width: CORNER, height: CORNER, borderColor: '#fff' },
  tl: { top: 0, left: 0, borderTopWidth: 3, borderLeftWidth: 3, borderTopLeftRadius: RL },
  tr: { top: 0, right: 0, borderTopWidth: 3, borderRightWidth: 3, borderTopRightRadius: RL },
  bl: { bottom: 0, left: 0, borderBottomWidth: 3, borderLeftWidth: 3, borderBottomLeftRadius: RL },
  br: { bottom: 0, right: 0, borderBottomWidth: 3, borderRightWidth: 3, borderBottomRightRadius: RL },
  hint: {
    position: 'absolute',
    left: 20,
    right: 20,
    bottom: 48,
    backgroundColor: 'rgba(12,12,14,0.78)',
    borderColor: C.edgeStrong,
    borderWidth: 1,
    borderRadius: R,
    padding: 14
  },
  hintText: { color: C.fg, textAlign: 'center', fontSize: 14.5 }
})
