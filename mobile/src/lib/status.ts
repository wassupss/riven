import type { AgentStatus } from '@riven/remote'
import { C } from './theme'

// An agent's status, in words and colour: the agent list and the terminal list.
// Waiting on you is the accent (the one thing here that asks for attention);
// running is the agent violet.
export const STATUS: Record<AgentStatus, { label: string; color: string }> = {
  busy: { label: '실행 중', color: C.accent2 },
  waiting: { label: '확인 필요', color: C.accent },
  done: { label: '완료', color: C.ok },
  idle: { label: '대기', color: C.dim }
}
