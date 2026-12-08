// Whether an agent may run a command in a new terminal without asking first.
//
// riven_open_panel(kind:'terminal', command) hands the string to a login shell,
// so it is arbitrary code execution with the user's privileges — started by a
// model, on a machine with their SSH keys and repositories on it. The feature is
// worth having (an agent opening a second CLI beside itself is the point), but
// "run anything, silently" is not the same request.
//
// So: launching a known agent CLI at its prompt is allowed outright, and
// everything else asks the user. That keeps the intended use frictionless and puts a human in front
// of the rest.

// Bare launchers only. Not a list of "trusted programs" — a list of things whose
// whole purpose is to start an interactive assistant in a terminal.
const AGENT_LAUNCHERS = new Set(['claude', 'codex', 'gemini', 'aider', 'cursor-agent', 'opencode'])

// Shell syntax that turns one command into several, or redirects it. An
// allowlisted launcher is only allowed if the command is JUST that launcher and
// its flags: `claude; rm -rf ~` must not ride in on `claude`.
const SHELL_METACHARACTERS = /[;&|<>`$(){}\n\r]/

export type CommandVerdict =
  | { allow: true; reason: 'agent-launcher' }
  | { allow: false; reason: 'not-an-agent-launcher' | 'shell-syntax' | 'arguments' }

// A model name as the CLIs take it ("opus", "gpt-5.2-codex", "claude-opus-4-1[1m]").
const MODEL_NAME = /^[\w.:[\]-]+$/

// The launcher alone, or with the model picked. Nothing else rides along:
// the same word starts very different things depending on what follows it
// (`claude -p "..."` and `codex exec "..."` run a task with nobody at the
// prompt, `--dangerously-skip-permissions` and `-c sandbox_mode=...` take
// the CLI's own asking away), and those are what the person should see first.
function plainArguments(args: string[]): boolean {
  if (args.length === 0) return true
  if (args.length === 1) return /^--model=/.test(args[0]) && MODEL_NAME.test(args[0].slice('--model='.length))
  return args.length === 2 && (args[0] === '--model' || args[0] === '-m') && MODEL_NAME.test(args[1])
}

export function classifyTerminalCommand(command: string): CommandVerdict {
  const trimmed = command.trim()
  if (SHELL_METACHARACTERS.test(trimmed)) return { allow: false, reason: 'shell-syntax' }
  // The first word as typed. A path is not taken for the launcher by its last
  // part (`/tmp/x/claude` is whatever was put there), and an env-var prefix
  // (`FOO=1 claude`) is not a launcher invocation we recognise.
  const [first = '', ...args] = trimmed.split(/\s+/)
  if (!AGENT_LAUNCHERS.has(first)) return { allow: false, reason: 'not-an-agent-launcher' }
  if (!plainArguments(args)) return { allow: false, reason: 'arguments' }
  return { allow: true, reason: 'agent-launcher' }
}

export const KNOWN_AGENT_LAUNCHERS = [...AGENT_LAUNCHERS]
