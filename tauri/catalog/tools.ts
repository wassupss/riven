// riven's MCP tool catalog: the tool definitions, their schemas and the prompt the
// agent is given. The Rust MCP server (src-tauri/src/services/mcp) serves them;
// tauri/build.mjs writes this into catalog.json. Nothing here runs at app time.

export interface McpToolDef {
  name: string
  ko: string
  en: string
  description: string
  inputSchema: Record<string, unknown>
}

const obj = (
  props: Record<string, unknown>,
  required?: string[]
): Record<string, unknown> => ({
  type: 'object',
  properties: props,
  ...(required ? { required } : {})
})
const str = { type: 'string' }
const num = { type: 'number' }
const bool = { type: 'boolean' }

// The full tool catalog (labels drive the settings toggles). `implemented` marks
// the tools this port can actually service today; the rest stay listed in
// settings but are not advertised to the agent until their panel lands.
// `advertised: false` keeps a tool callable (a session that learned it still
// works) while no longer listing it to new ones — for a tool another one covers.
export const MCP_TOOLS: Array<McpToolDef & { implemented: boolean; advertised?: boolean }> = [
  {
    name: 'riven_open_file',
    ko: '에디터에 파일 열기',
    en: 'Open file in editor',
    description:
      "Open a file in riven's code editor (optionally at a line) so the user can review it with you.",
    inputSchema: obj({ path: str, line: num }, ['path']),
    implemented: true
  },
  {
    name: 'riven_panels',
    ko: '패널 목록',
    en: 'List panels',
    description:
      "List riven's current panels (dock panes): id, kind, title and `root`, the folder each one works in. A workspace can hold several root folders; check each panel's root before you act in it.",
    inputSchema: obj({}),
    implemented: true
  },
  {
    name: 'riven_open_panel',
    ko: '패널 열기',
    en: 'Open panel',
    description:
      "Open a panel. kind: editor|terminal|chat|search|git|explorer|preview|notes|api|db. For an agent use kind=chat: `agent` claude|codex, `model` (claude: opus|sonnet|haiku|fable; codex: gpt-5.6-terra|gpt-5.6-luna|gpt-5.5), `title`. `message` is sent as its first prompt without waiting; for an answer, omit it and call riven_ask_agent. Use kind=terminal with `command` only for non-agent commands or on user request. `dir`: right|below|left|above. `root`: the root folder the panel works in (a path from riven_workspaces). Required when the workspace has several roots; terminal, chat, git, search and explorer take it. A terminal or chat answers with its pane id.",
    inputSchema: obj({ kind: str, command: str, dir: str, agent: str, model: str, message: str, title: str, root: str }, ['kind']),
    implemented: true
  },
  {
    name: 'riven_close_panel',
    ko: '패널 닫기',
    en: 'Close panel',
    description: 'Close a panel by its id (from riven_panels).',
    inputSchema: obj({ id: str }, ['id']),
    implemented: true
  },
  {
    name: 'riven_workspaces',
    ko: '워크스페이스 목록',
    en: 'List workspaces',
    description:
      "List open workspaces and which one is active. Each has `roots`: the folders it holds (the first is its own folder). A workspace with several roots is a group of folders used together; `group` is true then. Open a panel in one root with riven_open_panel's `root`.",
    inputSchema: obj({}),
    implemented: true
  },
  {
    name: 'riven_open_workspace',
    ko: '워크스페이스 열기',
    en: 'Open workspace',
    description:
      'Open a folder as a workspace, or switch to it if it is already open. This changes the workspace the user is looking at, so use it only when they ask to go there. `path` is an absolute folder path that exists.',
    inputSchema: obj({ path: str }, ['path']),
    implemented: true
  },
  {
    name: 'riven_add_root',
    ko: '워크스페이스에 루트 폴더 추가',
    en: 'Add a root folder',
    description:
      "Add a folder to a workspace's roots, so its files, git and terminals are at hand beside the workspace's own folder. Use it for a git worktree you made, or another repo the task spans. `path` is an absolute folder path that exists. `workspace` (a path from riven_workspaces) picks another open workspace; left out, it is yours. Returns the workspace's roots.",
    inputSchema: obj({ path: str, workspace: str }, ['path']),
    implemented: true
  },
  {
    name: 'riven_remove_root',
    ko: '워크스페이스에서 루트 폴더 제거',
    en: 'Remove a root folder',
    description:
      "Take a folder out of a workspace's roots (the folder itself is not touched, and a workspace's own folder cannot be removed). `workspace` as in riven_add_root. Returns the workspace's roots.",
    inputSchema: obj({ path: str, workspace: str }, ['path']),
    implemented: true
  },
  {
    name: 'riven_open_browser',
    ko: '브라우저에 URL 열기',
    en: 'Open URL in browser',
    description:
      "Open a URL in riven's browser panel so the user can see it. Same as riven_browser_open.",
    inputSchema: obj({ url: str }, ['url']),
    implemented: true,
    // riven_browser_open does the same and more; listing both cost every
    // Codex request its schema for nothing.
    advertised: false
  },
  {
    name: 'riven_screenshot',
    ko: '브라우저 스크린샷',
    en: 'Browser screenshot',
    description:
      'Capture the page in the browser panel as a PNG and return the file path; read it with the Read tool to see the page. With `url` it goes there first and waits for the page to load. It works while the panel is behind another tab (the page is then drawn at 1280x800).',
    inputSchema: obj({ url: str }),
    implemented: true
  },
  {
    name: 'riven_browser_open',
    ko: '브라우저: 열기',
    en: 'Browser: open',
    description:
      "Open a URL in the browser panel and wait for the page to load (up to 20s; `loading` is true in the answer if it had not finished). A bare host gets http://. Set new_tab=true to keep the current page. A page that cannot be reached still answers with its URL: read it to see the error. The panel keeps cookies/session.",
    inputSchema: obj({ url: str, new_tab: bool }, ['url']),
    implemented: true
  },
  {
    name: 'riven_browser_tab',
    ko: '브라우저: 탭 전환/닫기',
    en: 'Browser: tabs',
    description:
      "Switch to or close a browser tab. action: select | close. `index` is from the tabs list in riven_browser_state (the tab in front has active:true); without it the tab in front is meant.",
    inputSchema: obj({ action: str, index: num }, ['action']),
    implemented: true
  },
  {
    name: 'riven_browser_state',
    ko: '브라우저: 상태 읽기',
    en: 'Browser: state',
    description:
      'Current browser state: URL, page title, loading, back/forward availability and the open tabs (the one in front has active:true). A link that opens a new window becomes a new tab in front.',
    inputSchema: obj({}),
    implemented: true
  },
  {
    name: 'riven_browser_go',
    ko: '브라우저: 뒤로/앞으로/새로고침',
    en: 'Browser: navigate',
    description:
      'History/loading control, waiting for the page it lands on. action: back | forward | reload | stop.',
    inputSchema: obj({ action: str }, ['action']),
    implemented: true
  },
  {
    name: 'riven_browser_read',
    ko: '브라우저: 페이지 내용 읽기',
    en: 'Browser: read page',
    description:
      "Read the current page (it waits for a page that is still loading). outline=true is the way to read a page you are going to act on: one line per landmark, heading, text and control, each control with a ref (@e7) that click/fill/scroll take in place of a selector. Without it you get the page's visible text; with a CSS selector just that element (or that part's outline), or (no match). Set html=true for markup. Output over 8000 characters is cut: narrow it with a selector. Content inside an iframe is not included.",
    inputSchema: obj({ selector: str, html: bool, outline: bool }),
    implemented: true
  },
  {
    name: 'riven_browser_click',
    ko: '브라우저: 클릭',
    en: 'Browser: click',
    description:
      'Click an element: a ref from an outline read (@e7), or the first match of a CSS selector (scrolled into view, with the pointer and mouse events a real click has). If the click leaves the page, it waits for the new one and names it in the answer. (no match) when nothing matches.',
    inputSchema: obj({ selector: str }, ['selector']),
    implemented: true
  },
  {
    name: 'riven_browser_fill',
    ko: '브라우저: 입력/제출',
    en: 'Browser: fill',
    description:
      "Set a form control (a ref from an outline read such as @e7, or a CSS selector) and fire input+change (works on React-style controlled inputs). An input/textarea takes text; a select takes an option's value or label; a checkbox/radio takes true|false; a contenteditable takes text. submit=true submits its form (or presses Enter when there is none) and waits for the page it leads to.",
    inputSchema: obj({ selector: str, value: str, submit: bool }, ['selector', 'value']),
    implemented: true
  },
  {
    name: 'riven_browser_wait',
    ko: '브라우저: 대기',
    en: 'Browser: wait',
    description:
      'Wait until a CSS selector matches (for pages that render after load). timeout_ms defaults to 5000, max 60000.',
    inputSchema: obj({ selector: str, timeout_ms: num }, ['selector']),
    implemented: true
  },
  {
    name: 'riven_browser_scroll',
    ko: '브라우저: 스크롤',
    en: 'Browser: scroll',
    description:
      'Scroll the page: pass a selector or an @ref to scroll it into view, y for an absolute position, or neither to jump to the bottom.',
    inputSchema: obj({ selector: str, y: num }),
    implemented: true
  },
  {
    name: 'riven_browser_logs',
    ko: '브라우저: 콘솔·네트워크 로그',
    en: 'Browser: console & network',
    description:
      "What the current page wrote to its console (with uncaught errors, unhandled rejections and resources that failed to load) or what it requested with fetch/XHR (method, status, time, URL). kind: console (default) | network. pattern keeps matching lines (a regex, case ignored); clear=true empties both after reading. Recording begins with the first call for a tab and goes on across its later pages, so the first answer is empty: reload or repeat the action, then ask again. The last 80 lines are returned.",
    inputSchema: obj({ kind: str, pattern: str, clear: bool }),
    implemented: true
  },
  {
    name: 'riven_browser_eval',
    ko: '브라우저: 자바스크립트 실행',
    en: 'Browser: eval JS',
    description:
      "Run JavaScript in the current page and return its value (an expression is awaited; a thrown error comes back as 'error: ...'). Prefer the specific tools above; use this only when they cannot express what you need. alert/confirm in the page open a dialog the user must answer, and the script waits for it.",
    inputSchema: obj({ js: str }, ['js']),
    implemented: true
  },
  {
    name: 'riven_agents',
    ko: '에이전트 목록',
    en: 'List agents',
    description:
      "List this workspace's agents, chat panes and terminals running a CLI agent: id, title, kind, cli (claude|codex), busy, replies (whether riven_ask_agent returns its answer), group (the team it is in) and, in a workspace with several root folders, folder (the one it works in: hand a repo's work to the agent whose folder it is). Check before delegating.",
    inputSchema: obj({}),
    implemented: true
  },
  {
    name: 'riven_ask_agent',
    ko: '에이전트에 위임',
    en: 'Delegate to an agent',
    description:
      "Delegate to another agent (`agent` = title or id from riven_agents). Returns its answer to THIS message (if it is mid-turn, after that turn). wait=false runs it in the background: returns at once and the answer reaches you as a new turn when done, don't poll. Use wait=false for work that may take over two minutes: a CLI moves a longer call to the background itself and the answer then arrives as a notification, not as this call's result (do not ask again meanwhile: a second message queues behind the first). A terminal agent is typed into; its answer returns only if riven_agents shows replies=true. A busy one is refused, retry when idle.",
    inputSchema: obj({ agent: str, message: str, wait: bool }, ['agent', 'message']),
    implemented: true
  },
  {
    name: 'riven_ask_agents',
    ko: '여러 에이전트에 위임',
    en: 'Delegate to agents',
    description:
      'Delegate to SEVERAL agents at once (parallel). By default waits and returns every reply; wait=false runs them in the background, each answer delivered to you as it lands.',
    inputSchema: obj(
      {
        tasks: {
          type: 'array',
          items: obj({ agent: str, message: str }, ['agent', 'message'])
        },
        wait: bool
      },
      ['tasks']
    ),
    implemented: true
  },
  {
    name: 'riven_group_add_agent',
    ko: '팀에 에이전트 추가',
    en: 'Add agent to team',
    description:
      "Open a new agent pane and put it on the team `group` (made if new; its first member leads). `agent` claude|codex (teams may mix), `model`, `persona`, `name` = nickname, `parent` = the member it reports to. To add an agent that is already open (incl. a CLI in a riven terminal) instead of spawning one, pass `pane` (id from riven_agents); it keeps its conversation.",
    inputSchema: obj(
      { group: str, name: str, persona: str, model: str, parent: str, agent: str, pane: str },
      ['group']
    ),
    implemented: true
  },
  {
    name: 'riven_group_remove_agent',
    ko: '팀에서 에이전트 빼기',
    en: 'Take agent off team',
    description:
      'Take a member off its team. Its pane stays open and keeps its conversation; only the team tie goes (a team left with one member is disbanded). `name` = member name or pane id; `group` narrows it to one team (two teams may both have a "reviewer"). `close: true` also closes the pane, and asks the user to confirm first (destructive).',
    inputSchema: obj({ group: str, name: str, close: bool }, ['name']),
    implemented: true
  },
  {
    name: 'riven_group_delete',
    ko: '팀 해체',
    en: 'Disband team',
    description:
      "Disband the team `group`: its goal and task list go, its members' panes stay open with their conversations. `close: true` also closes THIS team's panes (other agents and the user's own conversations are left alone), and asks the user to confirm first (destructive).",
    inputSchema: obj({ group: str, close: bool }, ['group']),
    implemented: true
  },
  {
    name: 'riven_group_broadcast',
    ko: '팀 전체에 전달',
    en: 'Broadcast to team',
    description:
      "Send one message to every other member of the team `group` and return all answers together (wait=false: in the background, each answer delivered to you when it lands). Each is asked in its own turn, so nobody is interrupted.",
    inputSchema: obj({ group: str, message: str, wait: bool }, ['group', 'message']),
    implemented: true
  },
  {
    name: 'riven_team_tasks',
    ko: '팀 작업 목록',
    en: 'Team tasks',
    description:
      "The shared task list of the team your pane is on: what is left of the team's goal and who has what. action = list (default) | add (text) | claim (id) | done (id, note: one line on how it ended) | goal (text: set what the team is finishing). Every teammate sees the same list, and it is shown to the user. Returns the list.",
    inputSchema: obj({ action: str, text: str, id: str, note: str }),
    implemented: true
  },
  {
    name: 'riven_team_update',
    ko: '팀 이름·리드 변경',
    en: 'Rename team / set lead',
    description:
      'Change a team: `name` renames it, `lead` (member name or pane id) makes that member the lead, to whom the others report. `team` picks the team by name; omit it for the team your own pane is on. Give either or both.',
    inputSchema: obj({ team: str, name: str, lead: str }),
    implemented: true
  },
  {
    name: 'riven_goal_start',
    ko: '목표 시작',
    en: 'Start a goal',
    description:
      "Open a goal board for `group`: one shared place the team works a problem out. `done_when` = what finished looks like, in plain words (you decide when it holds). `artifact` = optional file the conclusion is written to. Returns the goal id.",
    inputSchema: obj({ group: str, goal: str, done_when: str, artifact: str }, [
      'group',
      'goal',
      'done_when'
    ]),
    implemented: true
  },
  {
    name: 'riven_goal_state',
    ko: '목표판 읽기',
    en: 'Read the goal board',
    description:
      'The whole board: the goal, what finished looks like, every post so far (who, which round, ' +
      'what kind) and the members. This is how a member catches up, nobody has to be told what the ' +
      'others said.',
    inputSchema: obj({ goal_id: str }, ['goal_id']),
    implemented: true
  },
  {
    name: 'riven_goal_post',
    ko: '목표판에 올리기',
    en: 'Post to the goal board',
    description:
      'Add your own entry to the board outside a round. kind: proposal | critique | revision | vote | note.',
    inputSchema: obj({ goal_id: str, kind: str, text: str }, ['goal_id', 'text']),
    implemented: true
  },
  {
    name: 'riven_goal_round',
    ko: '목표 라운드 실행',
    en: 'Run a goal round',
    description:
      "Ask every member ONE question with the board as context; each answer is posted to the board. kind: proposal (independent) | critique (attacks what is posted; set exclude_author=true) | revision | vote. Costs one turn per member.",
    inputSchema: obj({ goal_id: str, ask: str, kind: str, exclude_author: bool }, ['goal_id', 'ask']),
    implemented: true
  },
  {
    name: 'riven_goal_finish',
    ko: '목표 종료',
    en: 'Close the goal',
    description:
      'Declare it settled: `summary` is the conclusion, and it goes on the board (and into the ' +
      "goal's `artifact` file, if it was given one). Close it when done_when holds, nothing else " +
      'ends a goal except the user stopping it.',
    inputSchema: obj({ goal_id: str, summary: str }, ['goal_id', 'summary']),
    implemented: true
  },
  {
    name: 'riven_start_pipeline',
    ko: '직렬 파이프라인 실행',
    en: 'Start pipeline',
    description:
      "Run a task through a SERIAL agent pipeline. `stages` is an ordered list; each stage is a fresh agent pane and its output feeds the next. Returns the combined result when the last stage finishes.",
    inputSchema: obj(
      {
        name: str,
        task: str,
        stages: {
          type: 'array',
          items: obj({ name: str, agent: str, model: str, instruction: str }, ['name'])
        }
      },
      ['name', 'task', 'stages']
    ),
    implemented: true
  },
  {
    name: 'riven_note_list',
    ko: '메모 목록',
    en: 'List notes',
    description:
      "List the user's scratch markdown notes in riven's Notes panel. Returns note id and title.",
    inputSchema: obj({ scope: str }),
    implemented: true
  },
  {
    name: 'riven_note_read',
    ko: '메모 읽기',
    en: 'Read note',
    description: 'Read one note as markdown. `note` is a note id or title (from riven_note_list).',
    inputSchema: obj({ note: str }, ['note']),
    implemented: true
  },
  {
    name: 'riven_schedule_add',
    ko: '일정·할 일 추가',
    en: 'Add reminder or to-do',
    description: 'On user request save an app-wide Riven Float TODO or reminder. Supply at (ISO 8601 datetime, local unless offset specified) OR afterMinutes (positive number from now). Omit both for an undated TODO. Returns the saved ID and time. Never runs commands or sends prompts.',
    inputSchema: obj({ title: str, at: str, afterMinutes: num }, ['title']),
    implemented: true
  },
  {
    name: 'riven_schedule_list',
    ko: '일정·할 일 조회',
    en: 'List reminders and to-dos',
    description: 'List global Riven Float reminders and TODOs sorted by time. Includes local current time and timezone. Completed items are omitted by default.',
    inputSchema: obj({ includeDone: bool }),
    implemented: true
  },
  {
    name: 'riven_note_write',
    ko: '메모 쓰기',
    en: 'Write note',
    description:
      "Write a SCRATCH note (Notes panel, NOT a repo file) so the user can see it. Creates a new note and answers with its id; pass that id (or the note's title) as `note` to replace it instead. For working notes/summaries. To document into the repo, use riven_doc_write.",
    inputSchema: obj({ title: str, body: str, note: str }, ['title', 'body']),
    implemented: true
  },
  {
    name: 'riven_note_append',
    ko: '메모 이어쓰기',
    en: 'Append note',
    description: 'Append markdown to the end of an existing note (nothing is overwritten).',
    inputSchema: obj({ note: str, body: str }, ['note', 'body']),
    implemented: true
  },
  {
    name: 'riven_doc_write',
    ko: '문서(.md) 쓰기',
    en: 'Write doc',
    description:
      'Write a markdown DOCUMENT as a real file in the workspace and open it. Bare names go under .claude/docs/. Refuses to clobber unless overwrite is true; never writes outside the workspace.',
    inputSchema: obj({ path: str, body: str, overwrite: bool }, ['path', 'body']),
    implemented: true
  },
  {
    name: 'riven_note_save_file',
    ko: '메모를 파일로 저장',
    en: 'Save note to file',
    description:
      'Save a note as a real .md file in the workspace. Refuses to clobber unless overwrite is true.',
    inputSchema: obj({ note: str, path: str, overwrite: bool }, ['note', 'path']),
    implemented: true
  },
  {
    name: 'riven_api_request',
    ko: 'HTTP 요청 실행',
    en: 'HTTP request',
    description: 'Run an HTTP request and return status/headers/body.',
    inputSchema: obj({ method: str, url: str, headers: { type: 'object' }, body: str }, [
      'method',
      'url'
    ]),
    implemented: true
  },
  {
    name: 'riven_db_connections',
    ko: 'DB: 데이터 소스 목록',
    en: 'DB: data sources',
    description: "List the user's saved database connections (name, kind, host, database, read-only). Use a name with the other riven_db_* tools.",
    inputSchema: obj({}),
    implemented: true
  },
  {
    name: 'riven_db_browse',
    ko: 'DB: 스키마/객체 탐색',
    en: 'DB: browse',
    description:
      'Browse a data source. Without schema: its schemas and the databases on the server. With schema: tables, views, sequences and routines (with row estimates and comments).',
    inputSchema: obj({ connection: str, database: str, schema: str }, ['connection']),
    implemented: true
  },
  {
    name: 'riven_db_describe',
    ko: 'DB: 테이블 구조',
    en: 'DB: describe',
    description:
      'Columns (type, null, default, PK, comment), constraints and indexes of a table or view. table may be schema-qualified. ddl=true returns the CREATE statement (also works for views, sequences, functions).',
    inputSchema: obj({ connection: str, table: str, schema: str, database: str, ddl: bool }, ['connection', 'table']),
    implemented: true
  },
  {
    name: 'riven_db_query',
    ko: 'DB: 읽기 쿼리',
    en: 'DB: read query',
    description:
      'Run ONE read-only SQL statement (SELECT/WITH/EXPLAIN/SHOW) in a read-only transaction with a 30s timeout. Returns a text table; limit defaults to 100 rows (max 1000). Writes and side-effect functions are refused.',
    inputSchema: obj({ connection: str, sql: str, database: str, limit: num }, ['connection', 'sql']),
    implemented: true
  },
  {
    name: 'riven_db_execute',
    ko: 'DB: 변경 실행(확인 필요)',
    en: 'DB: execute (confirmed)',
    description:
      'Run data/schema changes (INSERT/UPDATE/DELETE/DDL) in one transaction, all or nothing. The user sees the SQL and must approve it first; refused on read-only data sources.',
    inputSchema: obj({ connection: str, statements: { type: 'array', items: str }, database: str }, [
      'connection',
      'statements'
    ]),
    implemented: true
  }
]

const TOOL_BY_NAME = new Map(MCP_TOOLS.map((t) => [t.name, t]))

// Tool names this port can actually service (advertised to the agent).
export function implementedToolNames(): string[] {
  return MCP_TOOLS.filter((t) => t.implemented && t.advertised !== false).map((t) => t.name)
}

// ---- one loopback HTTP MCP server for the whole app ---------------------------
//
// Streamable-HTTP MCP, hand-rolled (JSON responses only — the CLI never needs
// the SSE leg for a tools-only server). Verified against the real CLI: a
// `{type:"http", url, headers:{Authorization}}` entry in --mcp-config reports
// `connected` and lists the tools, and the CLI echoes our Mcp-Session-Id back.
//
// Why HTTP and not the old stdio relay + unix socket: the relay design needed a
// script on disk, a socket file per launch (which piled up after every crash /
// hot restart), a config that went stale the moment the socket uid changed, and
// a ZDOTDIR shim to smuggle the config into hand-typed CLIs. A loopback port +
// a per-run capability token has none of that state: nothing on disk, nothing
// to sweep, and a stale config simply fails to connect instead of pointing at a

export const MCP_TOOL_PREFIX = 'mcp__riven'

// Documents the tools for the agent (--append-system-prompt), mirroring native.
// One line per area, each shown only when at least one of its tools is being
// advertised to this pane. It used to describe every tool unconditionally, so a
// user who switched the browser tools off still paid for — and the agent still
// read about — tools it could not call.
export const PROMPT_LINES: Array<[string[], string]> = [
  [['riven_open_file'], "- 코드/파일을 사용자와 함께 볼 땐 riven_open_file(path, line?)로 riven 에디터에 엽니다."],
  [['riven_panels', 'riven_open_panel', 'riven_close_panel', 'riven_workspaces', 'riven_open_workspace'], "- riven의 패널/워크스페이스를 파악·조작할 수 있습니다: riven_panels(현재 패널 목록, 각 패널의 root 포함), riven_open_panel(kind, command?, dir?, root?), riven_close_panel(id), riven_workspaces(워크스페이스와 roots: 그룹이면 여러 폴더), riven_open_workspace(path), riven_add_root(path)·riven_remove_root(path)(워크트리 같은 폴더를 워크스페이스 루트로 추가/제거). 루트가 여럿인 워크스페이스에서는 riven_open_panel에 root(riven_workspaces의 roots 중 하나)를 주세요. 주지 않으면 패널이 어느 폴더에서 열릴지 헷갈릴 수 있습니다. 에이전트(Claude Code·Codex)를 새로 띄울 땐 터미널이 아니라 채팅 패널로 엽니다: riven_open_panel(kind='chat', agent='codex', message='첫 지시', dir='right'), 돌려받은 패널 id로 riven_ask_agent를 쓸 수 있습니다. 터미널(kind='terminal', command=...)은 사용자가 터미널/CLI를 원할 때나 에이전트가 아닌 명령에만 씁니다."],
  [['riven_api_request'], "- HTTP/API 테스트는 riven_api_request(method, url, headers?, body?)로 실행하고 상태/본문을 돌려받습니다."],
  [['riven_db_connections', 'riven_db_browse', 'riven_db_describe', 'riven_db_query', 'riven_db_execute'], "- 사용자가 riven에 등록한 DB를 직접 볼 수 있습니다: riven_db_connections로 데이터 소스를 확인하고, riven_db_browse(connection, schema?)·riven_db_describe(connection, table)로 구조를 파악한 뒤 riven_db_query(connection, sql)로 읽기 쿼리를 실행합니다. 데이터·스키마 변경은 riven_db_execute(connection, statements)만 쓰며, 사용자가 SQL을 보고 승인해야 실행됩니다."],
  [['riven_browser_open', 'riven_browser_state', 'riven_browser_read', 'riven_browser_click', 'riven_screenshot'], "- riven 브라우저를 직접 운전할 수 있습니다: riven_browser_open(url, new_tab?), riven_browser_state(), riven_browser_read(selector?, html?, outline?), riven_browser_click/fill/wait/scroll, riven_browser_go(action), riven_browser_tab(action, index?), riven_browser_logs(kind?), riven_screenshot(url?). 조작할 페이지는 riven_browser_read(outline=true)로 읽고, 거기 나온 @ref를 click/fill에 넘기면 셀렉터를 추측하지 않아도 됩니다. 콘솔 오류와 요청 실패는 riven_browser_logs로 봅니다. 열기·이동·클릭은 페이지 로드를 기다린 뒤 답합니다. 페이지는 쿠키·세션을 유지합니다."],
  [['riven_schedule_add', 'riven_schedule_list'], "- 사용자가 부탁한 알림과 TODO는 Riven Float 공통 일정에 등록합니다. riven_schedule_add(title, afterMinutes? 또는 at?)로 한 건씩 저장하고 반환값을 확인하세요. at은 ISO 날짜·시간, afterMinutes는 지금부터 몇 분 뒤입니다. 기한 없는 할 일은 title만 지정하세요. 시간이나 대상이 모호한 알림은 먼저 물어보세요. riven_schedule_list(includeDone?)로 현재 시각과 일정을 확인합니다."],
  [['riven_note_write', 'riven_note_append', 'riven_note_read', 'riven_note_list', 'riven_doc_write'], "- 긴 결과(요약·계획·조사)는 대화에 쏟지 말고 riven_note_write(title, body, note?)로 메모에 남기세요(note 주면 갈아끼움). 이어쓰기 riven_note_append, 읽기 riven_note_read, 목록 riven_note_list. 문서로 저장소에 남길 땐 riven_doc_write(path, body)(.claude/docs 기준), 메모를 파일로는 riven_note_save_file."],
  [['riven_agents', 'riven_ask_agent', 'riven_ask_agents', 'riven_group_add_agent', 'riven_start_pipeline'], "- 다른 에이전트와 협업: riven_agents로 열린 동료(채팅·터미널의 Claude Code, Codex 등, cli 필드로 구분)를 확인하고, riven_ask_agent(agent, message)로 위임한 뒤 답을 받습니다. 다른 모델에게 검토·반론을 맡기면 서로의 결과를 교차 확인할 수 있습니다. 여러 명에 동시에는 riven_ask_agents(tasks=[{agent,message}…]). 새 동료는 riven_group_add_agent(group, name, persona?). 여러 단계를 순서대로 거칠 일은 riven_start_pipeline(name, task, stages=[{name, instruction}…])로 직렬 파이프라인을 돌립니다."]
]

export const PROMPT_HEAD = '이 세션에는 riven이 제공하는 도구가 있습니다. 적절할 때 사용하세요:'

