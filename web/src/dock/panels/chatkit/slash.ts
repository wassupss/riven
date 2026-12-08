// The slash-command menu of a chat composer: labels for Claude Code's own
// commands, the starter list before a session reports its real one, and the
// commands riven answers with its own UI. Shared by the chat panes.

// Descriptions for the built-in slash commands (Claude Code's own set). The live
// list comes from the session's init `slash_commands`; this only labels the ones
// we recognise, unknown entries (user skills / MCP prompts) show name-only.
export const SLASH_DESC: Record<string, { ko: string; en: string }> = {
  clear: { ko: '새 대화 시작 (컨텍스트 비우기)', en: 'Start a new conversation (clear context)' },
  compact: { ko: '대화를 요약해 컨텍스트 확보', en: 'Summarize the conversation to free context' },
  context: { ko: '컨텍스트 사용량 보기', en: 'Show context usage' },
  usage: { ko: '토큰 사용량·비용', en: 'Token usage and cost' },
  model: { ko: '모델 변경', en: 'Switch the model' },
  config: { ko: '설정 열기', en: 'Open settings' },
  resume: { ko: '이전 세션 불러오기', en: 'Resume a previous session' },
  mcp: { ko: 'MCP 서버 상태·연결 관리', en: 'MCP servers: status & connections' },
  agents: { ko: '서브에이전트 관리', en: 'Manage subagents' },
  'list-agents': { ko: '에이전트·세션 목록', en: 'List agents and sessions' },
  init: { ko: 'CLAUDE.md 생성', en: 'Create a CLAUDE.md' },
  'code-review': { ko: '변경/PR 코드 리뷰', en: 'Review a diff or PR' },
  'security-review': { ko: '보안 취약점 검사', en: 'Security vulnerability review' },
  verify: { ko: '변경 검증', en: 'Verify changes' },
  doctor: { ko: '설치 점검·진단', en: 'Diagnose the setup' },
  insights: { ko: '최근 세션 분석 리포트', en: 'Analyze recent sessions' },
  recap: { ko: '대화 요약', en: 'Recap the conversation' },
  'deep-research': { ko: '웹 리서치·교차검증', en: 'Fan out web research' },
  memory: { ko: 'CLAUDE.md·메모리 편집', en: 'Edit CLAUDE.md and memory' },
  review: { ko: '코드 리뷰', en: 'Review code' },
  batch: { ko: '대규모 변경 오케스트레이션', en: 'Orchestrate large-scale changes' },
  loop: { ko: '프롬프트 반복 실행', en: 'Run a prompt on a loop' },
  design: { ko: 'UI 목업·화면 설계', en: 'Draft UI mockups' },
  dataviz: { ko: '차트·대시보드 설계', en: 'Design charts and dashboards' }
}

// The CLI only emits its real `slash_commands` after the first message (stream-
// json waits for input before init), so a fresh pane seeds the menu with the
// actual headless built-ins and swaps to the exact session list (which adds
// skills / MCP prompts) once init arrives. These names are verified present in a
// headless session, commands that need an interactive terminal are excluded.
export const DEFAULT_SLASH = [
  'clear', 'compact', 'context', 'usage', 'model', 'agents',
  'list-agents', 'init', 'code-review', 'security-review', 'verify', 'doctor',
  'insights', 'recap', 'deep-research'
]
// Commands riven handles with its OWN native UI (the CLI's versions are
// interactive-terminal-only, so forwarding them headless does nothing). These are
// always offered and take precedence over any same-named CLI command.
export const NATIVE_SLASH = ['resume', 'mcp', 'model', 'config'] as const


// Codex's own commands, all of them, in the order its "/" popup lists them
// (read off that popup on 0.172, 2026-12-08). Some run a turn (/review,
// /init), some act on the conversation (/compact), some print something the
// chat shows as a note (/status, /mcp), some open a picker the chat draws as
// a card, and some open a screen of the TUI (/diff is a pager, /keymap,
// /hooks): for those the chat says the CLI is waiting and offers the
// terminal view. Leaving them out of the menu did not make them go away, it
// made the menu look broken. /resume, /model and /config are riven's own
// (Composer's `native`) and come first.
export const CODEX_SLASH = [
  'model', 'fast', 'presets', 'daybreak', 'ide', 'permissions', 'keymap', 'vim', 'experimental',
  'approve', 'memories', 'skills', 'import', 'hooks', 'review', 'rename', 'new', 'archive',
  'delete', 'resume', 'fork', 'worktree', 'app', 'init', 'compact', 'config', 'recap', 'plan',
  'voice', 'goal', 'agents', 'side', 'copy', 'export', 'raw', 'tui', 'diff', 'mention', 'status',
  'daemon', 'rc', 'warnings', 'cd', 'pwd', 'usage', 'title', 'statusline', 'theme', 'pets', 'mcp',
  'plugins', 'logout', 'exit', 'feedback', 'ps'
] as const
export const CODEX_SLASH_DESC: Record<string, { ko: string; en: string }> = {
  model: { ko: '모델과 추론 강도 선택', en: 'Choose the model and reasoning effort' },
  fast: { ko: '1.5배 속도 (사용량 증가)', en: '1.5x speed, increased usage' },
  presets: { ko: '재사용 프롬프트·슬래시 명령 실행/저장', en: 'Run or save reusable prompts and slash commands' },
  daybreak: { ko: '사이버보안 작업용 확장 접근 안내', en: 'Learn about broader access for cybersecurity work' },
  ide: { ko: 'IDE의 선택 영역·열린 파일을 컨텍스트로 포함', en: 'Include selection and open files from your IDE' },
  permissions: { ko: 'Codex에 허용할 범위 선택', en: 'Choose what Codex is allowed to do' },
  keymap: { ko: 'TUI 단축키 변경', en: 'Remap TUI shortcuts' },
  vim: { ko: '입력창 Vim 모드 전환', en: 'Toggle Vim mode for the composer' },
  experimental: { ko: '실험 기능 켜기/끄기', en: 'Toggle experimental features' },
  approve: { ko: '자동 리뷰가 거부한 요청 한 번 재시도 승인', en: 'Approve one retry of a recent auto-review denial' },
  memories: { ko: '메모리 사용·생성 설정', en: 'Configure memory use and generation' },
  skills: { ko: '스킬 사용', en: 'Use skills for specific tasks' },
  import: { ko: 'Claude Code의 설정·프로젝트·최근 대화 가져오기', en: 'Import setup, this project and recent chats from Claude Code' },
  hooks: { ko: '라이프사이클 훅 보기·관리', en: 'View and manage lifecycle hooks' },
  review: { ko: '현재 변경 사항 리뷰', en: 'Review my current changes' },
  rename: { ko: '현재 스레드 이름 바꾸기', en: 'Rename the current thread' },
  new: { ko: '새 대화 시작', en: 'Start a new chat' },
  archive: { ko: '이 세션 보관', en: 'Archive this session' },
  delete: { ko: '이 세션 영구 삭제', en: 'Permanently delete this session' },
  resume: { ko: '저장된 대화 이어가기', en: 'Resume a saved chat' },
  fork: { ko: '현재 대화 분기', en: 'Fork the current chat' },
  worktree: { ko: '새 워크트리에서 대화 시작/이어가기', en: 'Start or continue a conversation in a new worktree' },
  app: { ko: '데스크톱 앱에서 이 세션 이어가기', en: 'Continue this session in the Desktop app' },
  init: { ko: 'AGENTS.md 생성', en: 'Create an AGENTS.md' },
  compact: { ko: '대화를 요약해 컨텍스트 확보', en: 'Summarize the conversation to free context' },
  config: { ko: 'Codex 환경설정', en: 'Configure Codex preferences' },
  recap: { ko: '지금 대화 요약', en: 'Summarize the current conversation now' },
  plan: { ko: '계획 모드로 전환', en: 'Switch to Plan mode' },
  voice: { ko: '음성 시작/중지', en: 'Start or stop voice' },
  goal: { ko: '장기 작업의 목표 설정·보기', en: 'Set or view the goal for a long-running task' },
  agents: { ko: '에이전트 커맨드 센터 열기', en: 'Open the agent command center' },
  side: { ko: '곁가지 대화 시작', en: 'Start a side conversation' },
  copy: { ko: '마지막 응답 복사', en: 'Copy the last response or part of it' },
  export: { ko: '대화를 마크다운으로 내보내기', en: 'Export the conversation as markdown' },
  raw: { ko: '복사하기 좋은 원본 스크롤백 모드 전환', en: 'Toggle raw scrollback mode' },
  tui: { ko: '다음 실행의 TUI 모드 선택', en: 'Choose the TUI mode for the next launch' },
  diff: { ko: 'git diff 보기 (추적 안 된 파일 포함)', en: 'Show git diff (including untracked files)' },
  mention: { ko: '파일 멘션', en: 'Mention a file' },
  status: { ko: '세션 설정·토큰 사용량 보기', en: 'Session configuration and token usage' },
  daemon: { ko: '로컬 백그라운드 서버 관리', en: 'Manage the local background server' },
  rc: { ko: '백그라운드 서버 원격 제어 관리', en: 'Manage remote control for the background server' },
  warnings: { ko: '보관된 경고·진단 정보 보기', en: 'View retained warnings and diagnostics' },
  cd: { ko: '작업 디렉터리 변경', en: 'Change the working directory' },
  pwd: { ko: '현재 작업 디렉터리 보기', en: 'Show the working directory' },
  usage: { ko: '계정 사용량 보기·한도 리셋 사용', en: 'View account usage or use a limit reset' },
  title: { ko: '터미널 제목에 표시할 항목 설정', en: 'Configure the terminal title' },
  statusline: { ko: '상태 줄에 표시할 항목 설정', en: 'Configure the status line' },
  theme: { ko: '구문 강조 테마 선택', en: 'Choose a syntax highlighting theme' },
  pets: { ko: '터미널 펫 선택/숨기기', en: 'Choose or hide the terminal pet' },
  mcp: { ko: '연결된 MCP 서버·도구 보기', en: 'List MCP servers and tools' },
  plugins: { ko: '플러그인 둘러보기', en: 'Browse plugins' },
  logout: { ko: 'Codex 로그아웃', en: 'Log out of Codex' },
  exit: { ko: 'Codex 종료', en: 'Exit Codex' },
  feedback: { ko: '로그 보내기 또는 ZIP 저장', en: 'Send logs to maintainers or save a ZIP' },
  ps: { ko: '백그라운드 터미널 목록', en: 'List background terminals' }
}

/** The menu's commands: riven's own first, then the session's (deduped). */
export function menuCommands(session: string[], native: readonly string[] = NATIVE_SLASH): string[] {
  return [...native, ...session.filter((c) => !native.includes(c))]
}

/** The commands matching a bare "/query" input (no space yet), else []. */
export function slashMatches(input: string, commands: string[], max = 80): string[] {
  if (!/^\/[^\s]*$/.test(input)) return []
  const q = input.slice(1).toLowerCase()
  return commands.filter((c) => c.toLowerCase().startsWith(q)).slice(0, max)
}

/** A bare "/name" that riven answers itself, else null. */
export function nativeCommand(text: string, native: readonly string[] = NATIVE_SLASH): string | null {
  const cmd = text.trim().match(/^\/([\w-]+)$/)?.[1]
  return cmd && native.includes(cmd) ? cmd : null
}

/** A command's description in the UI language ('' for one riven does not know). */
export function slashDesc(name: string, lang: string, cli: 'claude' | 'codex' = 'claude'): string {
  const d = (cli === 'codex' ? CODEX_SLASH_DESC[name] : undefined) ?? SLASH_DESC[name]
  return d ? (lang === 'ko' ? d.ko : d.en) : ''
}

/**
 * "/model" with or without a name. The CLI chat never lets one through to
 * the CLI: Claude Code saves a /model pick as the person's global default.
 * undefined: not a /model command; null: bare; else the name asked for.
 */
export function modelCommand(text: string): string | null | undefined {
  const m = text.trim().match(/^\/model(?:\s+(\S.*))?$/)
  if (!m) return undefined
  return m[1]?.trim() || null
}
