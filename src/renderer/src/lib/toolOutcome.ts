// How a tool call ended, as the chat view shows it. A call the person dismissed
// or refused is not an error: the agent's own failure and the person's choice
// read differently, so they must not share one red "오류" badge.
//
// The texts are the ones riven's CLI hook sends back (services/clichat/hooks.rs:
// CANCELLED_MESSAGE, DENIED_MESSAGE). Keep the prefixes in step with them.
export type ToolOutcome = 'running' | 'done' | 'error' | 'cancelled' | 'denied'

const CANCELLED_PREFIX = 'riven: the user cancelled'
// What the CLI itself returns when the person dismisses its own dialog (Esc, or
// "no" on a question in the terminal). The person chose it, so it is a cancel.
const CLI_DISMISSED_PREFIX = "The user doesn't want to proceed with this tool use"
const DENIED_TEXT = 'The user denied this in riven.'

export function toolOutcome(running: boolean, result: { text: string; isError: boolean } | null): ToolOutcome {
  if (running || !result) return 'running'
  if (result.text.startsWith(CANCELLED_PREFIX) || result.text.startsWith(CLI_DISMISSED_PREFIX)) return 'cancelled'
  if (result.text.trim() === DENIED_TEXT) return 'denied'
  return result.isError ? 'error' : 'done'
}
