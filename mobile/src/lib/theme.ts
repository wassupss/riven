import { Platform } from 'react-native'

// riven's palette and scale, the same values as the desktop's tokens
// (web/src/styles.css :root), so the phone reads as the same product.
//
// How the colours are used is part of it:
//   accent   ember. The one hot thing on a screen: what is waiting on you.
//   accent2  violet. Agent work (a subagent, something running for you).
//   primary  a solid neutral fill for the main action, never the accent.
export const C = {
  bg: '#0c0c0e', // canvas
  bg2: '#111113', // chrome: bars, grouped lists
  bg3: '#18181b', // raised: chips, pressed rows, bubbles
  well: '#08080a', // input wells and code, sunk below the canvas
  hairline: 'rgba(255,255,255,0.06)', // dividers inside a group
  edge: 'rgba(255,255,255,0.09)', // control and group borders
  edgeStrong: 'rgba(255,255,255,0.14)',
  fg: '#e6e6ea',
  dim: '#8b8b94',
  title: '#a6a6ae', // micro-labels: between fg and dim
  accent: '#ff7847',
  accentMuted: 'rgba(255,120,71,0.13)',
  accentBorder: 'rgba(255,120,71,0.42)',
  accent2: '#a18fff',
  accent2Muted: 'rgba(161,143,255,0.14)',
  accent2Border: 'rgba(161,143,255,0.42)',
  ok: '#4cc38a',
  warn: '#e2b053',
  bad: '#e5534b',
  info: '#5eb1ef',
  primary: '#e6e6ea',
  onPrimary: '#0c0c0e',
  press: 'rgba(230,230,234,0.07)',
  scrim: 'rgba(0,0,0,0.5)'
}

// Radius steps (desktop: 10 with 0.6 / 0.8 / 1.4 steps).
export const R = 10
export const RS = 6
export const RM = 8
export const RL = 14

export const MONO = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' })

// The side margin every screen shares.
export const GUTTER = 16
