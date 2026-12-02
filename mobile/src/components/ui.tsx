import { Children, type ReactNode } from 'react'
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { C, R, RL } from '@/lib/theme'

// The few pieces every screen is built from, so the same kind of thing looks
// the same everywhere: one button, one grouped list, one section label.

export type IconName = keyof typeof Ionicons.glyphMap

/** The label over a group: small, tracked, quieter than what it names. */
export function SectionLabel({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }): JSX.Element {
  return (
    <View style={[s.section, style]}>
      <Text style={s.sectionText} numberOfLines={1}>
        {children}
      </Text>
    </View>
  )
}

/** Rows that belong together: one outlined block, hairlines between rows. */
export function Group({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }): JSX.Element {
  // toArray drops the nulls a conditional row leaves behind.
  const rows = Children.toArray(children)
  return (
    <View style={[s.group, style]}>
      {rows.map((c, i) => (
        <View key={i} style={i > 0 && s.divide}>
          {c}
        </View>
      ))}
    </View>
  )
}

/** One row of a Group. Without onPress it is plain; with it, it shows a press. */
export function Row({
  icon,
  iconColor,
  title,
  sub,
  right,
  chevron,
  disabled,
  onPress,
  left
}: {
  icon?: IconName
  iconColor?: string
  title: string
  sub?: string
  right?: ReactNode
  chevron?: boolean
  disabled?: boolean
  onPress?: () => void
  left?: ReactNode
}): JSX.Element {
  return (
    <Pressable
      style={({ pressed }) => [s.row, pressed && !!onPress && s.pressed, disabled && s.off]}
      disabled={disabled || !onPress}
      onPress={onPress}
    >
      {left}
      {icon && <Ionicons name={icon} size={18} color={iconColor ?? C.dim} />}
      <View style={s.rowBody}>
        <Text style={s.rowTitle} numberOfLines={1}>
          {title}
        </Text>
        {!!sub && (
          <Text style={s.rowSub} numberOfLines={1}>
            {sub}
          </Text>
        )}
      </View>
      {right}
      {chevron && <Ionicons name="chevron-forward" size={16} color={C.dim} />}
    </Pressable>
  )
}

/**
 * The main action is a solid neutral fill (primary); the accent is kept for
 * what needs attention. `quiet` is an outlined secondary, `danger` a
 * destructive one.
 */
export function Button({
  label,
  onPress,
  kind = 'primary',
  icon,
  busy,
  disabled,
  style,
  compact
}: {
  label: string
  onPress: () => void
  kind?: 'primary' | 'quiet' | 'danger'
  icon?: IconName
  busy?: boolean
  disabled?: boolean
  style?: StyleProp<ViewStyle>
  compact?: boolean
}): JSX.Element {
  const ink = kind === 'primary' ? C.onPrimary : kind === 'danger' ? C.bad : C.fg
  return (
    <Pressable
      style={({ pressed }) => [
        s.button,
        compact && s.buttonCompact,
        kind === 'primary' ? s.primary : s.quiet,
        kind === 'danger' && s.danger,
        pressed && s.buttonPressed,
        (disabled || busy) && s.off,
        style
      ]}
      disabled={disabled || busy}
      onPress={onPress}
    >
      {busy ? (
        <ActivityIndicator color={ink} />
      ) : (
        <>
          {icon && <Ionicons name={icon} size={compact ? 15 : 18} color={ink} />}
          <Text style={[s.buttonText, compact && s.buttonTextCompact, { color: ink }]} numberOfLines={1}>
            {label}
          </Text>
        </>
      )}
    </Pressable>
  )
}

/** A status as a dot and a word. The word is left out for `quiet` states. */
export function Status({ color, label }: { color: string; label?: string }): JSX.Element {
  return (
    <View style={s.status}>
      <View style={[s.dot, { backgroundColor: color }]} />
      {!!label && <Text style={[s.statusText, { color }]}>{label}</Text>}
    </View>
  )
}

/** A note across the top of a screen: something is off and here is why. */
export function Banner({ icon, color, children }: { icon: IconName; color?: string; children: ReactNode }): JSX.Element {
  return (
    <View style={s.banner}>
      <Ionicons name={icon} size={16} color={color ?? C.warn} />
      <Text style={s.bannerText}>{children}</Text>
    </View>
  )
}

/** What a screen says when it has nothing to list. */
export function Empty({
  icon,
  title,
  text,
  children
}: {
  icon?: IconName
  title?: string
  text?: string
  children?: ReactNode
}): JSX.Element {
  return (
    <View style={s.empty}>
      {icon && (
        <View style={s.emptyIcon}>
          <Ionicons name={icon} size={22} color={C.dim} />
        </View>
      )}
      {!!title && <Text style={s.emptyTitle}>{title}</Text>}
      {!!text && <Text style={s.emptyText}>{text}</Text>}
      {children}
    </View>
  )
}

const s = StyleSheet.create({
  section: { paddingHorizontal: 4, marginTop: 20, marginBottom: 8 },
  sectionText: { color: C.title, fontSize: 12, fontWeight: '600', letterSpacing: 0.4 },
  group: {
    backgroundColor: C.bg2,
    borderColor: C.edge,
    borderWidth: 1,
    borderRadius: RL,
    overflow: 'hidden'
  },
  divide: { borderTopColor: C.hairline, borderTopWidth: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingVertical: 12, paddingHorizontal: 14 },
  pressed: { backgroundColor: C.press },
  off: { opacity: 0.45 },
  rowBody: { flex: 1, gap: 2 },
  rowTitle: { color: C.fg, fontSize: 15.5 },
  rowSub: { color: C.dim, fontSize: 12.5 },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 50,
    borderRadius: R + 2,
    paddingHorizontal: 20
  },
  buttonCompact: { minHeight: 36, borderRadius: R, paddingHorizontal: 14, gap: 6 },
  primary: { backgroundColor: C.primary },
  quiet: { backgroundColor: C.bg3, borderColor: C.edge, borderWidth: 1 },
  danger: { backgroundColor: 'transparent', borderColor: 'rgba(229,83,75,0.4)' },
  buttonPressed: { opacity: 0.8 },
  buttonText: { fontSize: 16, fontWeight: '600' },
  buttonTextCompact: { fontSize: 14 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  statusText: { fontSize: 12.5, fontWeight: '500' },
  banner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 9,
    padding: 12,
    borderRadius: R,
    backgroundColor: C.bg3,
    borderColor: C.edge,
    borderWidth: 1
  },
  bannerText: { flex: 1, color: C.fg, fontSize: 13.5, lineHeight: 19 },
  empty: { alignItems: 'center', paddingHorizontal: 28, paddingVertical: 36, gap: 8 },
  emptyIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.bg3,
    borderColor: C.edge,
    borderWidth: 1,
    marginBottom: 6
  },
  emptyTitle: { color: C.fg, fontSize: 16, fontWeight: '600', textAlign: 'center' },
  emptyText: { color: C.dim, fontSize: 14, lineHeight: 21, textAlign: 'center' }
})
