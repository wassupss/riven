// CLI chat (experimental): riven's chat view over the REAL interactive
// `claude`, not the headless `-p --input-format stream-json` driver of
// services/chat.
//
// A session is a hidden pty (services/pty, the same login shell and riven
// environment a terminal gets) running `claude` in the workspace. Nothing is
// scraped for structure:
//
// - the conversation comes from the session's transcript JSONL, tailed by
//   offset (transcript.rs), branch-resolved, sent to the page as items;
// - state comes from the CLI's hooks, posted straight to the loopback server
//   (hooks.rs): a turn started/ended, it waits on the person, a permission
//   request (answered from a riven card, or left to the CLI's own dialog);
// - the text of a reply still streaming comes from the MessageDisplay hook
//   (stream.rs: the reply's own markdown, a few lines at a time). Only a CLI
//   without that hook (Codex) has it read from the pty's screen (preview.rs,
//   a tolerant heuristic). The JSONL version replaces it.
//
// Input is typed into the pty: a bracketed paste and Enter (images as pasted
// file paths, files as @-mentions). Slash commands, skills, /compact work
// because it is the CLI itself. Questions come through the PermissionRequest
// hook and are answered there; numbered menus on screen (plan approval, the
// trust dialog) are drawn as cards and answered with keys; anything else is
// answered in the terminal view, which attaches to the same pty by its key.
//
// The model and the permission mode are flags of the process: switching is
// a restart with --resume at a turn boundary (life.rs), never /model, which
// writes the person's global default. An idle session is parked (process
// stopped) and resumed by the next message; a new CLI binary on disk
// restarts it the same way.

pub mod agents;
mod background;
pub mod attach;
pub mod cli_defaults;
pub mod codex;
pub mod hooks;
mod ink;
pub mod life;
pub mod preview;
pub mod stream;
pub mod transcript;

#[cfg(test)]
mod measure;
#[cfg(test)]
mod probe;
#[cfg(test)]
mod replay;

use hooks::Decision;
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{mpsc, Arc, Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};
use tauri::AppHandle;
use transcript::{Chunk, Delta, Item, Store, Tail};

/// Wide enough that a reply never wraps on the hidden screen (wrapping would
/// break the preview's line structure), tall enough for a reply in flight.
pub const COLS: u16 = 220;
pub const ROWS: u16 = 50;

const TICK_BUSY: Duration = Duration::from_millis(200);
const TICK_IDLE: Duration = Duration::from_millis(1000);
// Keystrokes sent before the TUI drew its input box can be lost; a message
// waits for it this long at most.
const READY_TIMEOUT: Duration = Duration::from_secs(20);
// Between the paste and the Enter: the TUI handles a paste as one event and
// an Enter that arrives in the same read can be taken as part of it.
const PASTE_SETTLE: Duration = Duration::from_millis(120);
const MENU_SETTLE: Duration = Duration::from_millis(800);
/// After riven's own interrupt, how long one in the transcript is taken for it.
const STEER_SETTLE: Duration = Duration::from_secs(5);
/// How long after typing a message its turn should have started; past it, a
/// message still sitting in the input box gets its Enter again.
const UNSENT_CHECK: Duration = Duration::from_millis(2500);
const UNSENT_TRIES: u8 = 3;
/// After a Stop hook with a message still queued in the CLI: how long its
/// own turn has to show up in the transcript before the pane is idle.
/// How long after a Codex slash command its output is read off the screen,
/// and when to stop looking (it opened a menu, or printed nothing).
/// How long another text has to stay on the screen, growing, before it
/// takes the preview's place.
const RIVAL_AFTER: Duration = Duration::from_millis(1000);
const PRINT_SETTLE: Duration = Duration::from_millis(1200);
const PRINT_GIVE_UP: Duration = Duration::from_secs(6);
const HANDOFF_WAIT: Duration = Duration::from_millis(2500);
/// A turn the transcript closed (turn_duration) whose Stop hook never came.
const LOST_STOP: Duration = Duration::from_secs(3);
/// A message typed in whose turn never started, with the CLI idle at its
/// input box: how long the pane goes on saying "working" for it.
const NEVER_STARTED: Duration = Duration::from_secs(20);
/// Longer than any compaction takes; past it the pane stops waiting for its end.
const COMPACT_LIMIT: Duration = Duration::from_secs(600);
// Subagent folders are looked at this often while anything runs.
const AGENTS_EVERY: Duration = Duration::from_secs(1);
// The CLI binary is compared with what this process started from.
const BIN_EVERY: Duration = Duration::from_secs(30);
// A killed pty leaves the registry on the control thread: a restart under
// the same key waits for that.
const GONE_TIMEOUT: Duration = Duration::from_secs(3);

// Inherited from a parent Claude Code (riven started from a Claude terminal
// in development). A CLI that sees them thinks it is a child session: it
// does not persist its transcript, so the chat would never see a message.
const SCRUB: &[&str] = &[
  "CLAUDECODE",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_CHILD_SESSION",
  "CLAUDE_CODE_SESSION_ID",
  "CLAUDE_CODE_SESSION_ATTENDED",
  "CLAUDE_CODE_MESSAGING_SOCKET",
  "CLAUDE_CODE_MESSAGING_TOKEN",
  "CLAUDE_CODE_CHILD_NOTES_DIR",
  "CLAUDE_CODE_EXECPATH",
  "CLAUDE_PID",
];

#[derive(Deserialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct StartOpts {
  pub cwd: String,
  pub resume: Option<String>,
  /// With `resume`: continue in a copy under a new id (--fork-session).
  pub fork: Option<bool>,
  pub model: Option<String>,
  pub permission_mode: Option<String>,
  pub config_dir: Option<String>,
  /// The chat settings the headless chat launches with (Settings > AI):
  /// riven's own tools switched off, built-in tools held back from the
  /// allow list (the CLI asks for them), the global prompt (with a group
  /// member's persona), and a custom agent.
  pub mcp_disabled: Option<Vec<String>>,
  pub tools_denied: Option<Vec<String>>,
  pub global_prompt: Option<String>,
  pub agent: Option<String>,
  /// "codex" runs the interactive codex (codex.rs); anything else claude.
  pub cli: Option<String>,
  /// With `resume`: load the conversation without starting a process (a
  /// parked session). The next message starts it, as for one parked for
  /// being idle.
  pub parked: Option<bool>,
  /// Park after this many idle seconds instead of life::PARK_AFTER (a personal
  /// assistant uses a shorter idle timeout).
  pub park_after_secs: Option<u64>,
}

impl StartOpts {
  pub fn is_codex(&self) -> bool {
    self.cli.as_deref() == Some("codex")
  }
}

/// What the launch adds to the command line besides `StartOpts`.
#[derive(Default, Debug)]
pub struct Flags {
  /// riven's MCP config is in $RIVEN_MCP_CONFIG.
  pub mcp: bool,
  /// A system prompt to append is in $RIVEN_CLICHAT_PROMPT.
  pub prompt: bool,
  /// The --allowedTools value.
  pub allowed: Option<String>,
}

/// The system prompt appended to the CLI's: riven's tool guide (with MCP),
/// then the person's own instructions, as the headless chat composes it.
pub fn system_prompt(mcp_prompt: Option<&str>, global: Option<&str>) -> Option<String> {
  let mut parts: Vec<String> = Vec::new();
  if let Some(p) = mcp_prompt.filter(|p| !p.trim().is_empty()) {
    parts.push(p.to_string());
  }
  if let Some(g) = global.map(str::trim).filter(|g| !g.is_empty()) {
    parts.push(format!("# 사용자 지정 지침\n{g}"));
  }
  (!parts.is_empty()).then(|| parts.join("\n\n"))
}

/// A message on its way into the TUI: text, and image files pasted after it.
#[derive(Clone, Debug, Default)]
pub struct Outgoing {
  pub text: String,
  pub images: Vec<String>,
  /// Typed while a turn runs and pushed in now (steer): see `steer`.
  pub now: bool,
}

/// The CLI's own "send this queued message now" after a message typed
/// while a turn runs (both CLIs otherwise hold it for the next tool
/// boundary, verified live). Claude Code 2.1.330: Ctrl+X Ctrl+S (its hint
/// under the queued message; the running tool goes to the background and
/// the message is sent at once, verified). Codex 0.158: Esc ("press esc to
/// interrupt and send immediately", its own hint).
pub fn send_now_keys(codex: bool) -> &'static [&'static str] {
  if codex { &["\x1b"] } else { &["\x18", "\x13"] }
}

#[derive(Clone, Copy, PartialEq)]
enum Ask {
  Permission,
  Question,
}

struct Pending {
  id: String,
  ask: Ask,
  tool: String,
  input: Value,
  tx: mpsc::Sender<Decision>,
}

struct Sess {
  key: String,
  label: String,
  session_id: String,
  /// What the process runs with now (cwd, model, mode, profile); a restart
  /// starts from it, resuming `session_id`.
  opts: StartOpts,
  store: Store,
  tail: Tail,
  sent: Vec<String>,
  /// The next items emit replaces what the page has (a fresh process).
  fresh: bool,
  busy: bool,
  /// The CLI is compacting the conversation (PreCompact .. PostCompact), since when.
  compacting: Option<Instant>,
  /// That compaction is all the CLI is doing (/compact, not one in mid-turn):
  /// `busy` is ours to put down when it ends, as no Stop follows it.
  compact_own: bool,
  waiting: bool,
  ready: bool,
  blocked: Option<&'static str>,
  // The input box has been on screen at least once (startup is not a menu).
  box_seen: bool,
  /// Codex: the input line has something on it (codex::Bottom::Held).
  held: bool,
  /// Codex: the heading of a screen that is neither the input line nor a
  /// menu the chat can draw, for the pane to name.
  screen: Option<String>,
  menu_since: Option<Instant>,
  menu: Option<preview::Menu>,
  terminal_pick: Option<(preview::Menu, Option<String>)>,
  /// The plan of an ExitPlanMode waiting in the TUI's approval menu.
  plan: Option<String>,
  /// The next prompt the CLI suggests in its idle input box.
  suggestion: Option<String>,
  started: Instant,
  queue: Vec<Outgoing>,
  /// The reply being written, from the MessageDisplay hook.
  stream: stream::Stream,
  preview: Option<String>,
  // What the screen showed when the real message landed: the same reply is
  // still on screen afterwards and must not come back as a preview.
  landed: Option<String>,
  // Another text the screen has kept showing in place of the preview, and
  // since when (see RIVAL_AFTER).
  rival: Option<(String, Instant)>,
  // The reply in flight is in the transcript: its preview is no longer read from
  // the screen (it would only repeat the reply), until the next message is sent.
  reply_landed: bool,
  terminal: bool,
  perms: Vec<Pending>,
  dead: bool,
  /// The process was stopped for being idle; the next message resumes it.
  parked: bool,
  /// The permission mode the CLI reports in its hooks (plan mode entered by
  /// the model, a plan approved into another mode).
  mode: Option<String>,
  /// Background agents/shells from the last Stop hook.
  background: Vec<Value>,
  last_active: Instant,
  reconfigure: bool,
  bin: Option<life::Fingerprint>,
  bin_path: Option<PathBuf>,
  bin_checked: Instant,
  updated: bool,
  agents: agents::Agents,
  agents_polled: Instant,
  /// Messages are typed one after another, never interleaved.
  typing: Arc<tokio::sync::Mutex<()>>,
  /// Lines Riven pasted in the current batch, up to (but not including) Enter.
  draft_lines: Option<usize>,
  /// Claude can put a submitted prompt back into its own input after Esc.
  claude_prompt: Option<ClaudePrompt>,
  after_escape: Option<ClaudeReset>,
  terminal_interrupt: Option<Instant>,
  /// When riven last interrupted a turn itself: Esc from the chat view, or a
  /// message pushed into a running turn ("send now").
  steered: Option<Instant>,
  /// Codex: a slash command just typed, and when. What it prints (/status,
  /// /mcp) is on the screen only: no hook, nothing in the rollout.
  /// With how many echoes of it the screen already held, so an earlier run
  /// of the same command is not taken for this one.
  printed: Option<(Instant, String, codex::EchoMark)>,
  /// A message typed in whose turn has not been seen to start: when it was
  /// typed (or Enter last pressed), how it begins, and the Enters pressed since.
  unsent: Option<(Instant, String, u8, usize)>,
  /// The CLI has taken a prompt and not finished with it (UserPromptSubmit ..
  /// Stop). `busy` alone also covers a message typed in and not yet taken.
  turn_open: bool,
  /// Prompts the CLI took while a turn was already running. It holds such a
  /// message back and, unless it is handed to the model on the way, runs it
  /// as a turn of its own once this one ends, with no UserPromptSubmit then
  /// (it came when the message was typed, verified on 2.1.337).
  queued: u32,
  /// A Stop came with a prompt queued: when, how long the conversation was,
  /// and what the turn answered. Until the transcript says whether the queued
  /// prompt runs on as its own turn, the pane is still working.
  handoff: Option<(Instant, usize, Option<String>)>,
  /// The transcript closed a turn (turn_duration) while the pane was busy.
  turn_ended: Option<Instant>,
  /// A message typed into an idle CLI whose turn has not been seen to start.
  awaiting: Option<Instant>,
  /// Codex: its rollout is read through this (codex.rs), and the session
  /// id of a new conversation arrives with SessionStart.
  codex: Option<codex::Translator>,
}

impl Sess {
  /// A session that has not started anything yet.
  #[allow(clippy::too_many_arguments)]
  fn new(key: String, label: String, session_id: String, opts: StartOpts, path: PathBuf, queue: Vec<Outgoing>, bin_path: Option<PathBuf>, codex: bool) -> Sess {
    let now = Instant::now();
    Sess {
      key,
      label,
      session_id,
      opts,
      store: Store::default(),
      agents: agents::Agents::new(&path),
      tail: Tail::new(path),
      sent: Vec::new(),
      fresh: true,
      busy: false,
      compacting: None,
      compact_own: false,
      waiting: false,
      ready: false,
      blocked: None,
      box_seen: false,
      held: false,
      screen: None,
      menu_since: None,
      menu: None,
      terminal_pick: None,
      plan: None,
      suggestion: None,
      started: now,
      queue,
      stream: stream::Stream::default(),
      preview: None,
      landed: None,
      rival: None,
      reply_landed: false,
      terminal: false,
      perms: Vec::new(),
      dead: false,
      parked: false,
      mode: None,
      background: Vec::new(),
      last_active: now,
      reconfigure: false,
      bin: bin_path.as_deref().and_then(life::fingerprint),
      bin_path,
      bin_checked: now,
      updated: false,
      agents_polled: now,
      typing: Arc::new(tokio::sync::Mutex::new(())),
      draft_lines: None,
      claude_prompt: None,
      after_escape: None,
      terminal_interrupt: None,
      steered: None,
      printed: None,
      unsent: None,
      turn_open: false,
      queued: 0,
      handoff: None,
      turn_ended: None,
      awaiting: None,
      codex: codex.then(codex::Translator::default),
    }
  }
}

static APP: OnceLock<AppHandle> = OnceLock::new();
static SESS: OnceLock<Mutex<HashMap<String, Arc<Mutex<Sess>>>>> = OnceLock::new();
/// What the page wants each pane's CLI told at the start of every turn (its
/// team: who is on it, the goal, the open tasks). Kept apart from the sessions
/// so it can be set for a pane whose CLI has not started yet.
static CONTEXT: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();

pub fn set_context(key: &str, text: Option<String>) {
  let mut m = CONTEXT.get_or_init(Default::default).lock().unwrap_or_else(|e| e.into_inner());
  match text.filter(|t| !t.trim().is_empty()) {
    Some(t) => m.insert(key.to_string(), t),
    None => m.remove(key),
  };
}

fn context_for(key: &str) -> Option<String> {
  CONTEXT.get()?.lock().unwrap_or_else(|e| e.into_inner()).get(key).cloned()
}

fn all() -> MutexGuard<'static, HashMap<String, Arc<Mutex<Sess>>>> {
  SESS.get_or_init(Default::default).lock().unwrap_or_else(|e| e.into_inner())
}
fn get(key: &str) -> Option<Arc<Mutex<Sess>>> {
  all().get(key).cloned()
}
fn lock(s: &Mutex<Sess>) -> MutexGuard<'_, Sess> {
  s.lock().unwrap_or_else(|e| e.into_inner())
}

/// CLI chats mid-turn: what quitting would cut off (lifecycle::busy).
pub fn running_count() -> usize {
  let list: Vec<Arc<Mutex<Sess>>> = all().values().cloned().collect();
  list.iter().filter(|s| { let st = lock(s); st.busy && !st.dead && !st.parked }).count()
}

/// Whether this pty key is a CLI chat's hidden process.
pub fn owns(key: &str) -> bool {
  get(key).is_some()
}

pub fn init(app: &AppHandle) {
  let _ = APP.set(app.clone());
  attach::sweep();
  crate::services::agentcli::register(crate::services::agentcli::Engine { open: open_count, restart: restart_panes });
}

/// Live CLI chats on a CLI ("claude" | "codex"): what an update reaches.
fn open_count(cmd: &str) -> u32 {
  let list: Vec<Arc<Mutex<Sess>>> = all().values().cloned().collect();
  list.iter().filter(|s| { let st = lock(s); !st.dead && st.opts.is_codex() == (cmd == "codex") }).count() as u32
}

/// An update applied or the Settings restart: the installed CLI behind
/// these panes, through the same turn-boundary restart a new binary on disk
/// gets (life.rs). A parked pane needs nothing: its next start is the new
/// one. (restarted now, after the turn).
fn restart_panes(cmd: Option<String>, key: Option<String>) -> crate::services::agentcli::BoxFut<(u32, u32)> {
  Box::pin(async move {
    let list: Vec<Arc<Mutex<Sess>>> = all().iter().filter(|(k, _)| key.as_deref().is_none_or(|x| x == k.as_str())).map(|(_, v)| v.clone()).collect();
    let (mut now, mut later) = (0, 0);
    for s in list {
      let mut st = lock(&s);
      if st.dead || st.parked || cmd.as_deref().is_some_and(|c| st.opts.is_codex() != (c == "codex")) {
        continue;
      }
      if st.busy || !st.perms.is_empty() || st.blocked.is_some() || st.terminal {
        later += 1;
      } else {
        now += 1;
      }
      st.updated = true;
      emit_state(&st);
    }
    (now, later)
  })
}

/// What a test's session sent to its page (there is no page in a test).
#[cfg(test)]
static SENT: Mutex<Vec<Value>> = Mutex::new(Vec::new());

fn emit(label: &str, payload: Value) {
  #[cfg(test)]
  SENT.lock().unwrap_or_else(|e| e.into_inner()).push(payload.clone());
  if let Some(app) = APP.get() {
    crate::commands::emit_ipc(app, label, "clichat:event", json!([payload]));
  }
}

fn emit_state(s: &Sess) {
  emit(
    &s.label,
    json!({
      "key": s.key, "kind": "state", "busy": s.busy, "compacting": s.compacting.is_some(), "waiting": s.waiting || s.menu.is_some(), "ready": s.ready,
      "blocked": s.blocked, "held": s.held, "screen": s.screen, "queue": s.queue.len(), "sessionId": s.session_id, "dead": s.dead, "terminal": s.terminal,
      "parked": s.parked, "mode": s.mode.clone().or_else(|| s.opts.permission_mode.clone()),
      "codexSettings": s.codex.as_ref().map(|tr| &tr.settings),
      "model": s.opts.model, "background": s.background, "menu": s.menu, "plan": s.plan, "suggestion": s.suggestion,
      "restartPending": s.reconfigure || s.updated
    }),
  );
}

/// The compaction is over (or given up on). True if anything changed.
fn end_compact(st: &mut Sess) -> bool {
  if st.compacting.take().is_none() {
    return false;
  }
  if std::mem::take(&mut st.compact_own) {
    st.busy = false;
  }
  true
}

/// The turn is over as far as the view is concerned: what it answered goes
/// out, and whatever was waiting on it (cards, a queued prompt, the
/// watchdogs) is let go. The caller sends the state.
fn finish_turn(st: &mut Sess, reply: Option<String>, error: Option<String>, interrupted: bool) {
  st.claude_prompt = None;
  emit_turn_done(st, reply, error, interrupted);
  st.busy = false;
  st.turn_open = false;
  st.queued = 0;
  st.handoff = None;
  st.turn_ended = None;
  st.awaiting = None;
  end_compact(st);
  st.waiting = false;
  st.plan = None;
  settle(st, None);
}

/// Whether anything in these items opens a turn: a message, or the result of
/// a background task handed to the model (a user record nobody typed).
fn opens_turn(items: &[Item]) -> bool {
  items.iter().any(|i| match i {
    Item::User { .. } => true,
    Item::Note { level, .. } => level == "task",
    _ => false,
  })
}

/// The last few replies in these items, newest last (what a streamed message
/// is matched against when the transcript lands).
fn recent_texts(items: &[Item]) -> Vec<&str> {
  let mut v: Vec<&str> = items.iter().rev().filter_map(|i| match i { Item::Text { text, .. } => Some(text.as_str()), _ => None }).take(4).collect();
  v.reverse();
  v
}

fn emit_ask(s: &Sess, p: &Pending) {
  let kind = if p.ask == Ask::Question { "question" } else { "permission" };
  emit(&s.label, json!({ "key": s.key, "kind": kind, "id": p.id, "tool": p.tool, "input": p.input }));
}

fn emit_agents(s: &Sess) {
  emit(&s.label, json!({ "key": s.key, "kind": "agents", "agents": s.agents.snapshot() }));
}

/// A turn is over: what it answered (the Stop hook's last message, else the
/// transcript's), for the roster, notifications and whoever asked
/// this pane something (riven_ask_agent, a phone).
fn emit_turn_done(s: &Sess, reply: Option<String>, error: Option<String>, interrupted: bool) {
  let reply = reply.filter(|r| !r.trim().is_empty()).or_else(|| transcript::last_reply(&s.store.branch()));
  emit(
    &s.label,
    json!({ "key": s.key, "kind": "turnDone", "reply": reply.unwrap_or_default(), "error": error, "interrupted": interrupted }),
  );
}

fn emit_title(s: &Sess) {
  emit(&s.label, json!({ "key": s.key, "kind": "meta", "title": s.store.title() }));
}

fn sq(s: &str) -> String {
  format!("'{}'", s.replace('\'', "'\\''"))
}

// The settings file every session of this run passes with --settings.
fn settings_file() -> Result<PathBuf, String> {
  static P: OnceLock<Result<PathBuf, String>> = OnceLock::new();
  P.get_or_init(|| {
    let base = crate::services::mcp::base_url().ok_or("riven's loopback server is not running")?;
    use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
    let dir = crate::services::paths::user_data().join("hooks");
    std::fs::DirBuilder::new().recursive(true).mode(0o700).create(&dir).map_err(|e| e.to_string())?;
    let file = dir.join("clichat-settings.json");
    let text = serde_json::to_string_pretty(&hooks::settings(base)).unwrap_or_default() + "\n";
    let mut f = std::fs::OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(&file).map_err(|e| e.to_string())?;
    std::io::Write::write_all(&mut f, text.as_bytes()).map_err(|e| e.to_string())?;
    Ok(file)
  })
  .clone()
}

/// The CLI's name for the mode the hooks report as "default" (2.1.330's
/// --permission-mode takes "manual", not "default").
fn mode_arg(m: &str) -> &str {
  if m == "default" { "manual" } else { m }
}

/// The command line the hidden shell execs. MCP config and prompt are
/// referenced as variables (the environment services/mcp computed for this
/// pane), the same values a typed `claude` gets from riven's shell shim.
///
/// The model and mode are per process flags: nothing here (or anywhere in
/// the CLI chat) types /model, which would write the person's global
/// default into ~/.claude/settings.json. Another model is a restart with
/// --resume and --model.
pub fn command_line(real: Option<&str>, flags: &Flags, settings: &str, opts: &StartOpts, session: &str, resume_from: Option<&str>, fork: bool) -> String {
  let mut c = vec![real.map(sq).unwrap_or_else(|| "claude".into())];
  if flags.mcp {
    c.push("--mcp-config \"$RIVEN_MCP_CONFIG\"".into());
  }
  if flags.prompt {
    c.push("--append-system-prompt \"$RIVEN_CLICHAT_PROMPT\"".into());
  }
  if let Some(a) = flags.allowed.as_deref().filter(|a| !a.is_empty()) {
    c.push(format!("--allowedTools {}", sq(a)));
  }
  c.push(format!("--settings {}", sq(settings)));
  if let Some(a) = opts.agent.as_deref().filter(|a| !a.is_empty()) {
    c.push(format!("--agent {}", sq(a)));
  }
  if let Some(m) = opts.model.as_deref().filter(|m| !m.is_empty() && *m != "default") {
    c.push(format!("--model {}", sq(m)));
  }
  if let Some(p) = opts.permission_mode.as_deref().filter(|p| !p.is_empty()) {
    c.push(format!("--permission-mode {}", sq(mode_arg(p))));
  }
  match resume_from {
    // A fork names its new id up front, so the transcript to tail is known
    // before the CLI writes it.
    Some(from) if fork => c.push(format!("--resume {} --fork-session --session-id {}", sq(from), sq(session))),
    Some(from) => c.push(format!("--resume {}", sq(from))),
    None => c.push(format!("--session-id {}", sq(session))),
  }
  c.join(" ")
}

/// Open a session for a pane, or reattach to the one it already has (a page
/// reload: the page starts empty, so everything is sent again).
pub async fn start(label: String, key: String, opts: StartOpts) -> Result<Value, String> {
  if let Some(s) = get(&key) {
    let mut st = lock(&s);
    if !st.dead {
      st.label = label;
      let items = st.store.branch();
      st.sent = items.iter().map(|i| i.key().to_string()).collect();
      emit(&st.label, json!({ "key": key, "kind": "items", "reset": true, "items": items }));
      emit_state(&st);
      emit_title(&st);
      emit_agents(&st);
      for p in &st.perms {
        emit_ask(&st, p);
      }
      if st.preview.is_some() {
        emit_preview(&st);
      }
      return Ok(json!({ "sessionId": st.session_id, "existed": true }));
    }
    drop(st);
    all().remove(&key);
  }
  launch(label, key, opts, Vec::new(), false).await
}

fn transcript_exists(opts: &StartOpts, id: &str) -> bool {
  if opts.is_codex() {
    return crate::services::agentcli::history::find_rollout(id).is_some();
  }
  transcript::transcript_path(&opts.cwd, opts.config_dir.as_deref(), id).is_file() || transcript::find_by_id(opts.config_dir.as_deref(), id).is_some()
}

/// `same`: the conversation the page already shows, in a new process (see
/// `relaunch`): its items stay up until the transcript is read again.
async fn launch(label: String, key: String, opts: StartOpts, queue: Vec<Outgoing>, same: bool) -> Result<Value, String> {
  if opts.cwd.is_empty() {
    return Err("no workspace folder".into());
  }
  let resume = opts.resume.as_deref().filter(|r| !r.is_empty()).map(str::to_string);
  if let Some(r) = &resume {
    if !transcript::is_uuid(r) {
      return Err("not a session id".into());
    }
  }
  // Only a conversation with a transcript can be resumed (a new chat that
  // never got a message has none, and --resume would refuse it): such an id
  // starts fresh under the same id.
  let resume_from = resume.clone().filter(|r| transcript_exists(&opts, r));
  let fork = opts.fork == Some(true) && resume_from.is_some();
  let codex = opts.is_codex();
  // Only the conversation is wanted, not a process: nothing to load when
  // there is no transcript yet (the first message starts it fresh).
  let parked = opts.parked == Some(true) && !codex;
  if parked && (resume_from.is_none() || fork) {
    return Ok(json!({ "sessionId": Value::Null, "existed": false, "parked": true }));
  }
  // Codex names a new conversation (and a fork) itself: its id comes with
  // the SessionStart hook.
  let session_id = match (codex, fork) {
    (true, true) => String::new(),
    (true, false) => resume_from.clone().unwrap_or_default(),
    (false, true) => crate::services::util::uuid(),
    (false, false) => resume.clone().unwrap_or_else(crate::services::util::uuid),
  };
  let (cmd, path, real) = if parked {
    // No process: no command line and no environment, only where the
    // transcript is (by its id when the folder name is hashed).
    let id = resume_from.clone().unwrap_or_default();
    let mut path = transcript::transcript_path(&opts.cwd, opts.config_dir.as_deref(), &id);
    if !path.is_file() {
      if let Some(p) = transcript::find_by_id(opts.config_dir.as_deref(), &id) {
        path = p;
      }
    }
    (String::new(), path, (HashMap::new(), None))
  } else if codex {
    let (extras, extra) = codex_env(&key, &opts).await;
    let real = extras.get("RIVEN_REAL_CODEX").cloned();
    let start = match (&resume_from, fork) {
      (Some(id), true) => codex::Start::Fork(id),
      (Some(id), false) => codex::Start::Resume(id),
      (None, _) => codex::Start::New,
    };
    let cmd = codex::command_line(real.as_deref(), &start, opts.model.as_deref(), opts.permission_mode.as_deref(), &extra);
    let path = resume_from.as_deref().filter(|_| !fork).and_then(crate::services::agentcli::history::find_rollout).unwrap_or_default();
    (cmd, path, (extras, real))
  } else {
    let settings = settings_file()?;
    let (extras, flags) = launch_env(&key, &opts).await;
    let real = extras.get("RIVEN_REAL_CLAUDE").cloned();
    let cmd = command_line(real.as_deref(), &flags, &settings.to_string_lossy(), &opts, &session_id, resume_from.as_deref(), fork);
    let path = transcript::transcript_path(&opts.cwd, opts.config_dir.as_deref(), &session_id);
    (cmd, path, (extras, real))
  };
  let (extras, real) = real;
  let bin_path = real.map(PathBuf::from).or_else(|| crate::services::shell_env::which(if codex { "codex" } else { "claude" }));
  let kept = StartOpts { resume: None, fork: None, parked: None, ..opts.clone() };
  let sess = Arc::new(Mutex::new(Sess::new(key.clone(), label.clone(), session_id.clone(), kept, path, queue, bin_path, codex)));
  // Publish before taking the handoff. Esc can always find either the held
  // messages or the new session, even during a parked pane's cold start.
  {
    let mut st = lock(&sess);
    all().insert(key.clone(), sess.clone());
    if same {
      if let Some(queue) = handoffs().remove(&key) {
        st.queue.extend(queue);
      }
    }
  }
  if parked {
    // The transcript as it is, and no process: send() resumes it (relaunch).
    let mut st = lock(&sess);
    st.parked = true;
    pump_transcript(&mut st);
    let items = st.store.branch();
    st.sent = items.iter().map(|i| i.key().to_string()).collect();
    st.fresh = false;
    let _ = st.store.take_dirty();
    emit(&st.label, json!({ "key": key, "kind": "items", "reset": true, "items": items }));
    emit_state(&st);
    emit_title(&st);
    return Ok(json!({ "sessionId": session_id, "existed": false, "parked": true }));
  }
  {
    let mut st = lock(&sess);
    if !codex && resume_from.is_some() {
      // Consume history before the new process can start background tasks.
      pump_transcript(&mut st);
    }
    // Whatever the page shows belongs to the process before this one. Not
    // when it is the same conversation coming back (a parked pane's next
    // message, another model): emptied, the whole conversation blinked away
    // and the reading position with it, to come back a moment later.
    if !same {
      emit(&st.label, json!({ "key": key, "kind": "items", "reset": true, "items": [] }));
    }
    emit_state(&st);
  }
  let launch = crate::services::pty::Launch { exec: true, env_remove: SCRUB };
  if let Err(e) = crate::services::pty::open_hidden(label, key.clone(), opts.cwd.clone(), cmd, COLS, ROWS, opts.config_dir.clone(), extras, launch).await {
    all().remove(&key);
    return Err(e);
  }
  tauri::async_runtime::spawn(run(sess));
  Ok(json!({ "sessionId": session_id, "existed": false }))
}

/// The pty's environment and the flags that read it: riven's MCP config
/// without the tools the person switched off, the appended prompt, and the
/// allow list (built-ins minus the held-back ones, riven's tools, every MCP
/// server the CLI sees), as services/chat starts the headless chat.
async fn launch_env(key: &str, opts: &StartOpts) -> (HashMap<String, String>, Flags) {
  let mut extras = crate::services::mcp::pty_env(key).await;
  let disabled = opts.mcp_disabled.clone().unwrap_or_default();
  if extras.contains_key("RIVEN_MCP_CONFIG") && !disabled.is_empty() {
    let env = crate::services::mcp::chat_env("claude", key, &disabled);
    match env.get("mcpConfig").and_then(Value::as_str) {
      Some(cfg) => {
        extras.insert("RIVEN_MCP_CONFIG".into(), cfg.to_string());
        extras.insert("RIVEN_MCP_PROMPT".into(), env.get("prompt").and_then(Value::as_str).unwrap_or("").to_string());
      }
      None => {
        extras.remove("RIVEN_MCP_CONFIG");
        extras.remove("RIVEN_MCP_PROMPT");
      }
    }
  }
  let mcp = extras.contains_key("RIVEN_MCP_CONFIG");
  let prompt = system_prompt(extras.get("RIVEN_MCP_PROMPT").filter(|_| mcp).map(String::as_str), opts.global_prompt.as_deref());
  if let Some(p) = &prompt {
    extras.insert("RIVEN_CLICHAT_PROMPT".into(), p.clone());
  }
  let external = crate::services::agentcli::mcp::configured_mcp_servers(&opts.cwd, opts.config_dir.as_deref().filter(|d| !d.is_empty())).await;
  let base = crate::services::agentcli::allowed_base(&opts.tools_denied);
  // riven's server as a whole: riven asks for its risky tools itself
  // (mcp::asks_first), so the CLI need not ask a second time.
  let allowed = crate::services::agentcli::mcp::allowed_tools_value(&base, crate::services::mcp::TOOL_PREFIX, &external, &[]);
  (extras, Flags { mcp, prompt: prompt.is_some(), allowed: Some(allowed) })
}

/// The environment and -c values of a Codex CLI chat: its hooks to the
/// /clichat route, riven's MCP server without the tools switched off, and the
/// developer instructions (riven's tool guide and the person's prompt),
/// unless the person set their own in ~/.codex/config.toml (as the terminal
/// shim does).
async fn codex_env(key: &str, opts: &StartOpts) -> (HashMap<String, String>, Vec<String>) {
  let mut extras = crate::services::mcp::pty_env(key).await;
  if let Some(base) = crate::services::mcp::base_url() {
    extras.insert("RIVEN_CLICHAT_URL".into(), format!("{base}/clichat"));
  }
  if !extras.contains_key("RIVEN_REAL_CODEX") {
    if let Some(p) = crate::services::mcp::shim::real_bin("codex").await {
      extras.insert("RIVEN_REAL_CODEX".into(), p);
    }
  }
  let env = crate::services::mcp::chat_env("codex", key, &opts.mcp_disabled.clone().unwrap_or_default());
  let url = env.get("url").and_then(Value::as_str);
  if let Some(t) = env.get("token").and_then(Value::as_str) {
    extras.insert("RIVEN_MCP_TOKEN".into(), t.to_string());
  }
  let timeout = env.get("timeoutSec").and_then(Value::as_u64).unwrap_or(600);
  let own = crate::services::mcp::shim::user_has_codex_instructions();
  let instructions = (!own).then(|| system_prompt(env.get("prompt").and_then(Value::as_str), opts.global_prompt.as_deref())).flatten();
  let mut extra = codex::hook_overrides();
  extra.extend(codex::mcp_overrides(url, timeout, instructions.as_deref()));
  (extras, extra)
}

/// Stop the process of a pane but keep nothing else: the half of a restart
/// before the new launch. Waits until the pty is gone from the registry, so
/// the new one can take the same key.
async fn halt(key: &str) {
  if let Some(s) = all().remove(key) {
    let mut st = lock(&s);
    st.dead = true;
    for p in st.perms.drain(..) {
      let _ = p.tx.send(Decision::Terminal);
    }
  }
  crate::services::pty::kill(key.to_string());
  let t = Instant::now();
  while crate::services::pty::exists(key) && t.elapsed() < GONE_TIMEOUT {
    tokio::time::sleep(Duration::from_millis(50)).await;
  }
}

/// A new process for the pane: another conversation (resume, fork, new) or
/// the same one with other flags. The page's own items are replaced by the
/// new transcript.
pub async fn restart(label: String, key: String, opts: StartOpts, queue: Vec<Outgoing>) -> Result<Value, String> {
  halt(&key).await;
  launch(label, key, opts, queue, false).await
}

// During halt/launch there is no session in the registry to interrupt.
fn handoffs() -> MutexGuard<'static, HashMap<String, Vec<Outgoing>>> {
  static HELD: OnceLock<Mutex<HashMap<String, Vec<Outgoing>>>> = OnceLock::new();
  HELD.get_or_init(Default::default).lock().unwrap_or_else(|e| e.into_inner())
}

// The same conversation in a new process (park/resume, model, mode, update).
fn relaunch(st: &Sess, queue: Vec<Outgoing>) {
  let opts = StartOpts { resume: Some(st.session_id.clone()), ..st.opts.clone() };
  let (label, key) = (st.label.clone(), st.key.clone());
  if !queue.is_empty() {
    handoffs().insert(key.clone(), queue);
  }
  tauri::async_runtime::spawn(async move {
    halt(&key).await;
    if let Err(e) = launch(label.clone(), key.clone(), opts, Vec::new(), true).await {
      handoffs().remove(&key);
      emit(&label, json!({ "key": key, "kind": "notice", "level": "error", "text": e }));
    }
  });
}

// One loop per process: tail the transcript, watch the screen, keep the
// streaming preview fresh, and decide when to park or restart.
async fn run(s: Arc<Mutex<Sess>>) {
  loop {
    let wait = {
      let mut st = lock(&s);
      if st.dead || st.parked {
        return;
      }
      pump(&mut st);
      let snap = life::Snapshot {
        dead: st.dead,
        parked: st.parked,
        busy: st.busy,
        asking: !st.perms.is_empty(),
        menu: st.blocked.is_some(),
        terminal: st.terminal,
        background: !st.background.is_empty() || st.agents.any_running(),
        reconfigure: st.reconfigure,
        updated: st.updated,
        idle_for: st.last_active.elapsed(),
        park_after: Duration::from_secs(st.opts.park_after_secs.unwrap_or(0)),
      };
      match life::next(&snap) {
        life::Next::Stay => {}
        life::Next::Park => {
          park(&mut st);
          return;
        }
        life::Next::Restart(why) => {
          if why == life::Why::Update {
            emit(&st.label, json!({ "key": st.key, "kind": "notice", "level": "update", "text": "updated" }));
          }
          st.dead = true;
          let queue = std::mem::take(&mut st.queue);
          relaunch(&st, queue);
          return;
        }
      }
      if st.busy || !st.ready { TICK_BUSY } else { TICK_IDLE }
    };
    tokio::time::sleep(wait).await;
  }
}

fn park(st: &mut Sess) {
  st.parked = true;
  st.ready = false;
  for p in st.perms.drain(..) {
    let _ = p.tx.send(Decision::Terminal);
  }
  crate::services::pty::kill(st.key.clone());
  emit_state(st);
}

// New transcript lines into the store (no event yet: pump sends the delta).
fn pump_transcript(st: &mut Sess) {
  if st.codex.is_some() {
    // The rollout is known from SessionStart (or the resume); its lines go
    // through the translator into the same store.
    if st.tail.path.is_file() {
      let Ok(chunk) = st.tail.read_with(|offset, line| (offset, line)) else { return };
      let tr = st.codex.as_mut().expect("codex");
      if matches!(&chunk, Chunk::Lines(lines) if lines.is_empty()) {
        return;
      }
      let before = tr.settings.clone();
      let lines = match chunk {
        Chunk::Lines(lines) => lines,
        Chunk::Restarted(lines) => {
          *tr = codex::Translator::default();
          st.store = Store::default();
          st.sent.clear();
          st.fresh = true;
          lines
        }
      };
      for (offset, line) in lines {
        for record in tr.translate_at(offset, &line) {
          st.store.ingest(&record);
        }
      }
      if before != tr.settings {
        emit_state(st);
      }
    }
    return;
  }
  if !st.tail.path.is_file() {
    // Long cwds get a hashed folder name: find the session by its id.
    if st.started.elapsed() > Duration::from_secs(3) {
      if let Some(p) = transcript::find_by_id(st.opts.config_dir.as_deref(), &st.session_id) {
        st.agents = agents::Agents::new(&p);
        st.tail = Tail::new(p);
      }
    }
  }
  if st.tail.path.is_file() {
    match st.tail.read() {
      Ok(Chunk::Lines(lines)) => {
        let mut changed = false;
        for l in lines {
          if st.fresh && !st.busy {
            st.store.ingest(&l);
          } else {
            changed |= st.store.ingest_live(&l, &mut st.background);
          }
        }
        if changed {
          emit_state(st);
          st.background.retain(background::running);
        }
      }
      Ok(Chunk::Restarted(lines)) => {
        st.store = Store::default();
        for l in lines {
          st.store.ingest(&l);
        }
        st.sent.clear();
        st.fresh = true;
      }
      Err(_) => {}
    }
  }
}

fn pump(st: &mut Sess) {
  pump_with_screen(st, crate::services::pty::screen_text);
}

fn pump_with_screen(st: &mut Sess, read_screen: impl FnOnce(&str) -> Option<String>) {
  // 1. The transcript.
  pump_transcript(st);
  if st.store.take_title_dirty() {
    emit_title(st);
  }
  let mut landed_now = false;
  let mut interrupted_now = false;
  if st.store.take_dirty() {
    let items = st.store.branch();
    let d = if std::mem::take(&mut st.fresh) { Delta::Reset(items.clone()) } else { transcript::delta(&st.sent, &items) };
    let landed_text = match d {
      Delta::None => false,
      Delta::Append(new) => {
        // Duration/usage records may arrive in the same read as the interrupt.
        interrupted_now = new.iter().rev().take_while(|i| !matches!(i, Item::User { .. } | Item::Text { .. } | Item::Tool { .. }))
          .any(|i| matches!(i, Item::Note { level, .. } if level == "interrupted"));
        // The transcript closes a turn with its duration. The Stop hook is
        // there first; when this is seen while still busy, it never came.
        // (Of a turn the CLI said it took: the end of the one before can land
        // just after the next message was typed in.)
        if st.busy && st.turn_open && st.handoff.is_none() && matches!(new.last(), Some(Item::TurnEnd { .. })) {
          st.turn_ended = Some(Instant::now());
        }
        let text = new.iter().any(|i| matches!(i, Item::Text { .. }));
        if st.turn_open && (text || new.iter().any(|i| matches!(i, Item::Tool { .. }))) {
          st.claude_prompt = None;
        }
        // The streamed message is in: what the hook sends next is another one.
        if text && st.stream.landed(recent_texts(&new)) {
          st.preview = None;
        }
        emit(&st.label, json!({ "key": st.key, "kind": "items", "reset": false, "items": new }));
        text
      }
      Delta::Reset(all) => {
        if st.stream.landed(recent_texts(&all)) {
          st.preview = None;
        }
        emit(&st.label, json!({ "key": st.key, "kind": "items", "reset": true, "items": all }));
        true
      }
    };
    st.sent = items.iter().map(|i| i.key().to_string()).collect();
    // The real message is in. The page is NOT told to drop the preview: it draws
    // it out to the transcript's text and clears it itself (cliChat.ts 'settle').
    if landed_text {
      st.reply_landed = true;
      // Codex has no MessageDisplay hook to retire the screen preview.
      // Never stitch the next screen tail onto a completed message or
      // replay that message as live text when the pane reattaches.
      if st.codex.is_some() {
        st.preview = None;
        st.rival = None;
      }
      landed_now = true;
    }
    // A Stop came with a prompt still queued in the CLI. If that prompt runs
    // on as a turn of its own, its record follows the turn's end here and the
    // pane simply stays busy until that turn's own Stop.
    if let Some((_, mark, _)) = &st.handoff {
      if items.len() > *mark && opens_turn(&items[*mark..]) {
        st.handoff = None;
        st.queued = 0;
      }
    }
  }
  // ... and if it does not (the CLI handed it to the model inside the turn that
  // just ended), that Stop was the end after all.
  if st.handoff.as_ref().is_some_and(|(at, _, _)| at.elapsed() > HANDOFF_WAIT) {
    let reply = st.handoff.take().and_then(|(_, _, r)| r);
    finish_turn(st, reply, None, false);
    codex_title(st);
    emit_state(st);
  }
  // The transcript closed the turn and no Stop hook followed (it was lost, or
  // timed out): without this the pane said "working" until it was restarted.
  if st.busy && st.compacting.is_none() && st.turn_ended.is_some_and(|t| t.elapsed() > LOST_STOP) {
    eprintln!("[clichat] {}: the turn ended in the transcript with no Stop hook", st.key);
    finish_turn(st, None, None, false);
    codex_title(st);
    emit_state(st);
  }
  // The turn was stopped in the CLI itself: Esc in the terminal view, or a
  // dialog turned down there. No Stop hook follows an interrupt, so the pane
  // went on saying "working" for good, holding back every message sent after
  // it and leaving its cards up. The transcript says so, as the conversation's
  // last word. Not the interrupt riven itself asks for with "send now": the
  // message that follows it starts the next turn.
  if interrupted_now && st.busy && (st.terminal_interrupt.is_some() || st.steered.is_none_or(|t| t.elapsed() > STEER_SETTLE)) {
    finish_terminal_interrupt(st);
  }
  // 2. Subagents, while anything may be running.
  if (st.busy || st.agents.any_running() || !st.background.is_empty()) && st.agents_polled.elapsed() >= AGENTS_EVERY {
    st.agents_polled = Instant::now();
    if st.agents.poll() {
      emit_agents(st);
    }
  }
  // 3. The CLI binary: an update on disk restarts the session at the next
  // turn boundary (life.rs), on the new version.
  if st.bin_checked.elapsed() >= BIN_EVERY {
    st.bin_checked = Instant::now();
    if let (Some(path), Some(was)) = (&st.bin_path, &st.bin) {
      let now = life::fingerprint(path);
      if now.is_some() && now.as_ref() != Some(was) && !st.updated {
        st.updated = true;
        emit_state(st);
      }
    }
  }
  // 4. The screen: is the CLI up, or is it asking something only the
  // terminal view (or a menu card) can answer?
  let screen = read_screen(&st.key);
  let extract = if st.codex.is_some() { codex::extract } else { preview::extract };
  // What the screen shows of a reply while no turn runs is an old one: the
  // last answer, or after a resume the conversation the CLI printed again.
  // Without this the first tick of the next turn could take it for the
  // reply in flight and stream it out a second time.
  if landed_now || !st.busy {
    st.landed = screen.as_deref().and_then(extract);
  }
  if let Some(screen) = &screen {
    let codex = st.codex.is_some();
    let bottom = codex.then(|| codex::bottom(screen));
    let boxed = bottom.map_or_else(|| preview::has_input_box(screen), |b| b == codex::Bottom::Free);
    let form = bottom == Some(codex::Bottom::Away) && codex::submit_form(screen);
    let mut blocked = if codex { codex::blocked(screen) } else { preview::blocked(screen) };
    // Codex, text on the input line: our own message between its paste and
    // its Enter, or what the person types in the terminal view. Not a menu.
    let held = bottom == Some(codex::Bottom::Held);
    if form {
      blocked = Some("menu");
    } else if boxed || held {
      st.box_seen = true;
      st.menu_since = None;
    } else if blocked.is_none() && st.box_seen && st.perms.is_empty() {
      // The input box went away and no card explains it: a menu or dialog.
      // Not on the first frame of a redraw.
      let since = *st.menu_since.get_or_insert_with(Instant::now);
      if since.elapsed() > MENU_SETTLE {
        blocked = Some("menu");
      }
    }
    // A card is up for it (permission, question): the TUI's own copy of
    // the dialog is not a second menu.
    // (The Agent command center is a list of conversations, not a question:
    // no card that would pick one.)
    let mut menu = if blocked.is_none() || blocked == Some("agents") || !st.perms.is_empty() {
      None
    } else if form {
      // A submitted form stays on screen while its keys are in flight.
      let submitting = st.blocked == Some("menu") && st.menu.is_none() && st.menu_since.is_some_and(|t| t.elapsed() < MENU_SETTLE);
      if submitting { None } else { preview::codex_form(screen) }
    } else {
      preview::menu(screen)
    };
    if let (true, Some(m)) = (codex, menu.as_mut()) {
      preview::two_columns(m);
    }
    // Enter can precede a redraw. Only commit the choice once the CLI
    // leaves the form, even if the view switched back in the meantime.
    if let Some((picked, after)) = &st.terminal_pick {
      let same = menu.as_ref().is_some_and(|m| m.title == picked.title && m.options == picked.options);
      if !same && (boxed || held || menu.is_some() || screen.contains("esc to interrupt")) {
        let option = &picked.options[picked.selected];
        emit(&st.label, json!({ "key": st.key, "kind": "terminalChoice", "after": after,
          "question": picked.title, "answer": option.label }));
        st.terminal_pick = None;
      }
    }
    // The first transcript read can be a reset, or the CLI may never record
    // the interruption. Only settle a real terminal key after the prompt returns.
    if boxed && blocked.is_none() && !st.terminal && st.perms.is_empty() && terminal_stopped(st, screen) {
      finish_terminal_interrupt(st);
    }
    // Do not join the ESC byte and the next bracketed paste in one CLI
    // input read, even when the interrupt record arrived immediately.
    if !st.busy && st.terminal_interrupt.is_some_and(|at| at.elapsed() >= TICK_BUSY * 2) {
      st.terminal_interrupt = None;
    }
    // Esc returns before Claude redraws its input. Do not release the next
    // message (or expose the restored text as a suggestion) until it is clean.
    if boxed && blocked.is_none() && !st.terminal && st.perms.is_empty() && st.terminal_interrupt.is_none() {
      if let Some(reset) = &mut st.after_escape {
        match reset.check(screen) {
          ResetAction::Wait => {}
          ResetAction::Clear(keys) => crate::services::pty::write(st.key.clone(), keys),
          ResetAction::Free => st.after_escape = None,
          ResetAction::Held => blocked = Some("claudeDraft"),
        }
      }
    }
    let ready = boxed && blocked.is_none() && st.after_escape.is_none() && st.terminal_interrupt.is_none() && st.draft_lines.is_none();
    // RIVEN_DEBUG_SCREEN=1: the lines this was decided on, whenever it
    // changes. What a pane stuck in the field was showing could not be told
    // afterwards (2026-12-08); this says it.
    if std::env::var("RIVEN_DEBUG_SCREEN").is_ok() && codex && (ready != st.ready || held != st.held) {
      let l: Vec<&str> = screen.lines().filter(|l| !l.trim().is_empty()).collect();
      eprintln!("[clichat-debug] {} ready={ready} held={held}\n{}", st.key, l[l.len().saturating_sub(7)..].join("\n"));
    }
    // A screen the chat has no card for: named, so the pane can say which.
    let named = if codex && blocked == Some("menu") && menu.is_none() { codex::screen_title(screen) } else { None };
    // Only while the box is the CLI's alone: idle, nothing of ours on its
    // way in, and the person not typing in the terminal view.
    let quiet = ready && !st.busy && !st.terminal && st.queue.is_empty() && !codex;
    let suggestion = if quiet { preview::input_text(screen) } else { None };
    if blocked != st.blocked || ready != st.ready || menu != st.menu || suggestion != st.suggestion || held != st.held || named != st.screen {
      st.held = held;
      st.screen = named;
      st.blocked = blocked;
      st.ready = ready;
      st.menu = menu;
      st.suggestion = suggestion;
      emit_state(st);
    }
  }
  // Codex: what a slash command printed, once the screen has settled on it.
  // Read from the scrollback, not the visible rows: a long /mcp list pushes
  // the command's own echo off the top. A turn that began (/review) or a
  // menu that opened (/model) is not output: nothing to collect.
  if let Some((at, cmd, before)) = st.printed.clone() {
    if st.turn_open || st.menu.is_some() {
      st.printed = None;
    } else if at.elapsed() > PRINT_SETTLE {
      let text = crate::services::pty::full_text(&st.key).and_then(|all| codex::command_output(&all, &cmd, &before));
      let gave_up = text.is_none() && at.elapsed() > PRINT_GIVE_UP;
      if text.is_some() || gave_up {
        st.printed = None;
      }
      if let Some(text) = text {
        emit(&st.label, json!({ "key": st.key, "kind": "notice", "level": "output", "text": text }));
      } else if gave_up && st.blocked.is_none() {
        // Nothing the chat can show came of it (MEASURED on 0.172: /diff in
        // the hidden terminal leaves the screen as it was). Said, so the
        // command does not look as if it was never sent.
        emit(&st.label, json!({ "key": st.key, "kind": "notice", "level": "quiet", "text": cmd }));
      }
    }
  }
  // A message whose Enter the CLI did not take. A long paste is still being
  // read in when the Enter arrives, and is then left sitting in the input box:
  // the pane said "working" over a CLI that had been asked nothing. Only while
  // the box still holds that very message (not a suggestion, not a menu, not
  // what the person types in the terminal view).
  if let (Some((at, head, tries, chars)), Some(screen)) = (st.unsent.clone(), &screen) {
    if at.elapsed() > UNSENT_CHECK && st.typing.try_lock().is_ok() {
      let boxed = if st.codex.is_some() { codex::input_text(screen) } else { preview::input_text(screen) };
      let held = !st.terminal && st.blocked.is_none() && st.perms.is_empty() && boxed.is_some_and(|b| holds_message(&b, &head, chars));
      if held && tries < UNSENT_TRIES {
        eprintln!("[clichat] {}: message still in the input box, Enter again ({})", st.key, tries + 1);
        crate::services::pty::write(st.key.clone(), "\r".into());
        st.unsent = Some((Instant::now(), head, tries + 1, chars));
      } else {
        st.unsent = None;
      }
    }
  }
  // Typed blind only into a CLI whose input line was never made out (a
  // version that draws it another way). Codex's has been measured on every
  // screen it has: once seen, a message waits for it to be free. Typing into
  // one of its lists picks from the list.
  let blind = st.terminal_interrupt.is_none() && st.after_escape.is_none() && st.blocked.is_none() && st.started.elapsed() > READY_TIMEOUT && !(st.codex.is_some() && st.box_seen);
  // A running CLI often shows an empty composer, including immediately
  // after an approval. Each ordinary message owns a separate turn.
  if !st.queue.is_empty() && (st.ready || blind) && !st.busy && can_type(st) {
    let next = st.queue.remove(0);
    type_message(st, next);
  }
  // A message typed into an idle CLI that never became a turn (the CLI took
  // it for something else, or dropped it), with the CLI sitting at its input
  // box: nothing is being worked on, whatever the pane says.
  // (Codex too: its UserPromptSubmit comes with the Enter. MEASURED 0.172.)
  if st.busy && !st.turn_open && st.unsent.is_none() && st.awaiting.is_some_and(|t| t.elapsed() > NEVER_STARTED) {
    st.awaiting = None;
    let idle = st.ready && st.perms.is_empty() && !st.terminal && screen.as_deref().is_some_and(|s| !s.contains("esc to interrupt"));
    if idle {
      eprintln!("[clichat] {}: a message never started a turn", st.key);
      st.busy = false;
      st.waiting = false;
      emit(&st.label, json!({ "key": st.key, "kind": "notice", "level": "unsent", "text": "the CLI did not start a turn for the last message" }));
      emit_state(st);
    }
  }
  // A compaction whose end never arrived (it failed, or this CLI has no
  // PostCompact) must not leave the pane working for good.
  if st.compacting.is_some_and(|t| t.elapsed() > COMPACT_LIMIT) && end_compact(st) {
    emit_state(st);
  }
  // 5. The reply in flight, for a CLI that does not send it (Codex): read
  // off the screen. With MessageDisplay it goes out from the hook itself.
  if st.codex.is_some() && st.blocked.is_some() {
    st.rival = None;
    set_preview(st, None);
  } else if st.busy && !st.stream.hooked() {
    // What the screen shows that is not the message that last landed (the
    // same text, or more or less of it: the screen keeps showing it, and
    // lays it out again as lines are added under it).
    let landed = st.landed.clone();
    let read = |t: &str| extract(t).filter(|t| !landed.as_deref().is_some_and(|l| shows_landed(l, t)));
    let mut cand = screen.as_deref().and_then(read);
    // A long answer runs off the top of the screen: its first line, the one
    // it is found by, is gone, and the preview stood still until the whole
    // answer landed. What is still shown carries on what was read before.
    if cand.is_none() && st.codex.is_some() {
      if let (Some(cur), Some(tail)) = (st.preview.as_deref(), screen.as_deref().and_then(codex::extract_tail)) {
        cand = codex::continue_reply(cur, &tail);
      }
    }
    // A turn is several messages: Codex says what it is about to do, runs
    // its tools, then answers. One of them landing used to end the preview
    // for the rest of the turn, so the answer itself, the long one, never
    // streamed: the pane said "working" and then showed all of it at once.
    // A different message on the screen after one landed is the next one.
    if st.reply_landed && cand.is_some() && st.compacting.is_none() {
      st.reply_landed = false;
      st.preview = None;
    }
    let from_screen = if st.reply_landed { None } else { cand };
    let next = pick_preview(st.preview.as_deref(), from_screen.clone());
    if next.is_some() {
      st.rival = None;
      set_preview(st, next);
    } else if let Some(other) = from_screen {
      // Not the preview further along. For a moment that is the last reply
      // or a menu passing by; one text that stays and grows is the reply in
      // flight, and the preview is what is out of date (a message taken for
      // the next one, say). Without this it stood there until the turn ended.
      let since = st.rival.as_ref().filter(|(r, _)| same_reply(r, &other)).map(|(_, t)| *t).unwrap_or_else(Instant::now);
      if since.elapsed() >= RIVAL_AFTER {
        st.rival = None;
        set_preview(st, Some(other));
      } else {
        st.rival = Some((other, since));
      }
    } else {
      // Not on the screen this tick: the time it has stayed starts over.
      st.rival = None;
    }
  }
}

/// The text a screen-read preview shows this tick. A candidate that is not
/// this reply further along is not taken: the screen can still show the last
/// reply or a menu for a moment, and switching to it made the streamed text
/// vanish and come back.
///
/// "Further along" is not "begins with what is shown": the TUI redraws what
/// it is writing. MEASURED on Codex 0.172 (the app's own log, 2026-12-08):
/// the opening backtick of `code` is printed and then the word drawn without
/// it, and when a line fills up the one before it is laid out again, so the
/// text read back shrank from 78 to 57 characters and later differed two
/// lines up. An exact prefix stopped the preview a few lines into the answer
/// for the rest of the turn. Another text altogether (the last reply, a
/// menu) shares next to nothing with what is shown; the same reply further
/// along shares most of it.
fn pick_preview(current: Option<&str>, from_screen: Option<String>) -> Option<String> {
  let cand = from_screen?;
  let Some(cur) = current else { return Some(cand) };
  // A partial VT repaint can briefly leave just the beginning of this
  // answer. The transcript is authoritative if the reply really was shorter.
  if cand.len() < cur.len() && cur.starts_with(&cand) {
    return Some(cur.to_owned());
  }
  same_reply(cur, &cand).then_some(cand)
}

/// Whether `cand` is the reply `cur` further along: they share at least
/// half of `cur` from the start. Spacing is left out of the comparison: once
/// the paragraph after a list starts, the blank line between the two is
/// drawn in (MEASURED, same log: 242 of 653 characters matched, the rest was
/// the same text one line down), and that stopped the preview for the rest
/// of the answer.
fn same_reply(cur: &str, cand: &str) -> bool {
  fn ink(t: &str) -> impl Iterator<Item = u8> + '_ {
    t.bytes().filter(|b| !b.is_ascii_whitespace())
  }
  let total = ink(cur).count();
  let same = ink(cur).zip(ink(cand)).take_while(|(a, b)| a == b).count();
  total > 0 && same * 2 >= total
}

/// Whether what the screen shows (`shown`) is still the message that landed
/// (`landed`: the screen as it was then): the same text, a copy of it laid
/// out again, or more or less of it.
///
/// "One begins with the other" is how more of it looks (the screen was a
/// line behind when it landed), and also how the next answer looks when it
/// opens with the words of a short one before it ("Review results" then
/// "Review results are as follows..."), which was then never previewed. So
/// for a short message it holds only while the two are about as long.
/// MEASURED 2026-12-08 in the app, the other way round: with no allowance
/// for a short one, "I'll run the command" read a moment early came back as
/// the next message and the answer after the tool was not previewed at all.
fn shows_landed(landed: &str, shown: &str) -> bool {
  const LONG: usize = 80;
  const MORE: usize = 200;
  let (a, b) = (landed.trim().chars().count(), shown.trim().chars().count());
  landed == shown || same_copy(landed, shown) || (stream::same_message(landed, shown) && (a.min(b) >= LONG || a.max(b) <= a.min(b) + MORE))
}

/// Whether two screen reads are one message drawn twice (the one that
/// landed, laid out again): they agree over half of the LONGER one. Half of
/// the shorter is not enough: a landed "Review results" would then claim
/// every later answer that begins "Review", and that answer was never
/// previewed.
fn same_copy(a: &str, b: &str) -> bool {
  fn ink(t: &str) -> impl Iterator<Item = u8> + '_ {
    t.bytes().filter(|b| !b.is_ascii_whitespace())
  }
  let longer = ink(a).count().max(ink(b).count());
  let same = ink(a).zip(ink(b)).take_while(|(x, y)| x == y).count();
  longer > 0 && same * 2 >= longer
}

fn set_preview(st: &mut Sess, text: Option<String>) {
  if st.preview != text {
    if st.turn_open && text.as_deref().is_some_and(|t| !t.is_empty()) {
      st.claude_prompt = None;
    }
    st.preview = text;
    emit_preview(st);
  }
}

fn emit_preview(st: &Sess) {
  let marks = st.preview.as_deref().filter(|_| st.codex.is_some())
    .and_then(|reply| crate::services::pty::styled_screen(&st.key).map(|screen| ink::marks(reply, &screen)))
    .unwrap_or_default();
  emit(&st.label, json!({ "key": st.key, "kind": "preview", "text": st.preview, "marks": marks }));
}

/// The keystrokes for one message: the text as a bracketed paste (a slash
/// command typed, so the CLI sees `/name` at the start of its input), then
/// each image path as a paste of its own (the CLI turns it into
/// "[Image #N]"), then Enter.
pub fn message_writes(m: &Outgoing) -> (Vec<String>, bool) {
  let text = m.text.replace("\r\n", "\n");
  let command = m.images.is_empty() && text.starts_with('/') && !text.contains('\n');
  let mut w = Vec::new();
  if command {
    w.push(text);
  } else {
    if !text.trim().is_empty() {
      let sep = if m.images.is_empty() { "" } else { " " };
      w.push(format!("\x1b[200~{text}{sep}\x1b[201~"));
    }
    for p in &m.images {
      w.push(format!("\x1b[200~{p}\x1b[201~"));
    }
  }
  (w, command)
}

/// Is what the input box shows the message that was typed into it? The CLI
/// folds a long paste into "[Pasted text #1 +40 lines]" and an image into
/// "[Image #1]"; anything else begins as the message does.
fn holds_message(boxed: &str, head: &str, chars: usize) -> bool {
  let boxed = boxed.trim();
  // Codex says how long the paste is ("[Pasted Content 1499 chars]",
  // MEASURED 0.172): another paste put there meanwhile is not this message.
  if let Some(n) = boxed.split("[Pasted Content ").nth(1).and_then(|r| r.split(' ').next()).and_then(|n| n.parse::<usize>().ok()) {
    return n.abs_diff(chars) <= 2;
  }
  if boxed.contains("[Pasted text") || boxed.contains("[Image #") {
    return true;
  }
  let n = boxed.chars().count().min(head.chars().count()).min(12);
  n >= 2 && boxed.chars().take(n).eq(head.chars().take(n))
}

/// How a message begins, as the input box would show it.
fn message_head(text: &str) -> String {
  text.trim().lines().next().unwrap_or("").trim().chars().take(24).collect()
}

struct ClaudePrompt {
  head: String,
  lines: usize,
  images: bool,
}

impl ClaudePrompt {
  fn new(m: &Outgoing) -> Self {
    Self::from_text(&m.text, !m.images.is_empty())
  }

  fn from_text(text: &str, images: bool) -> Self {
    Self {
      head: text.trim().lines().next().unwrap_or("").trim().chars().take(512).collect(),
      lines: text.bytes().filter(|&b| b == b'\n').count() + 1,
      images,
    }
  }

  fn matches(&self, input: &str) -> bool {
    let input = input.trim();
    (!input.is_empty() && (self.head == input || (input.len() >= 24 && self.head.starts_with(input))))
      || (self.images && input.starts_with("[Image #"))
      || ((self.lines > 1 || self.head.len() >= 500) && input.starts_with("[Pasted text"))
  }
}

struct ClaudeReset {
  prompt: ClaudePrompt,
  since: Instant,
  attempts: u8,
}

#[derive(Debug, PartialEq)]
enum ResetAction {
  Wait,
  Clear(String),
  Free,
  Held,
}

impl ClaudeReset {
  fn check(&mut self, screen: &str) -> ResetAction {
    // The old empty box often survives the first redraw. The regular pump
    // checks again, without spawning a timer or writing into a dialog.
    if self.since.elapsed() < TICK_BUSY * 2 || preview::interrupting(screen) {
      return ResetAction::Wait;
    }
    let Some(input) = preview::input_text(screen) else { return ResetAction::Free };
    if !self.prompt.matches(&input) || self.attempts >= 2 {
      return ResetAction::Held;
    }
    self.attempts += if self.prompt.lines > 64 { 2 } else { 1 };
    self.since = Instant::now();
    // Ctrl+E moves to the end even when the restored cursor is at column 0.
    ResetAction::Clear(format!("\x05{}", clear_paste(self.prompt.lines)))
  }
}

fn clear_paste(lines: usize) -> String {
  if lines > 64 { "\x03".to_string() } else { "\x15".repeat(lines * 2 - 1) }
}

fn type_message(st: &mut Sess, m: Outgoing) {
  let (writes, command) = message_writes(&m);
  if writes.is_empty() {
    return;
  }
  // The CLI reads a paste in at its own pace: the Enter waits longer for a long one.
  let bytes: usize = writes.iter().map(String::len).sum();
  let settle = PASTE_SETTLE + Duration::from_millis((bytes as u64 / 100).min(1500));
  if !command {
    if st.codex.is_none() && !st.terminal {
      st.claude_prompt = Some(ClaudePrompt::new(&m));
    }
    st.unsent = Some((Instant::now() + settle, message_head(&m.text), 0, m.text.replace("\r\n", "\n").chars().count()));
  }
  if command && st.codex.is_some() {
    let cmd = m.text.trim().to_string();
    let before = crate::services::pty::full_text(&st.key).map(|s| codex::echo_mark(&s, &cmd)).unwrap_or_default();
    st.printed = Some((Instant::now(), cmd, before));
  }
  let was_busy = st.busy;
  // A slash command may never produce a busy event. Report the paste
  // itself as unavailable until Enter and the next screen check.
  if command {
    st.ready = false;
  }
  // Prose always starts a turn. A slash command may not (/cost just
  // prints): its UserPromptSubmit hook says if it did.
  if !command {
    st.busy = true;
    if !was_busy {
      // A new turn: nothing of the last one is the reply in flight.
      st.stream.clear();
      st.preview = None;
      st.awaiting = Some(Instant::now());
    }
  }
  st.waiting = false;
  st.suggestion = None;
  st.last_active = Instant::now();
  emit_state(st);
  // Pushed in now only into a turn that is running: otherwise the message
  // starts its own turn and there is nothing to jump.
  let now: &'static [&'static str] = if m.now && was_busy { send_now_keys(st.codex.is_some()) } else { &[] };
  if !now.is_empty() {
    st.steered = Some(Instant::now());
  }
  let key = st.key.clone();
  st.draft_lines.get_or_insert(0);
  let typing = st.typing.clone();
  tauri::async_runtime::spawn(async move {
    let _turn = typing.lock().await;
    for (i, w) in writes.into_iter().enumerate() {
      if i > 0 {
        tokio::time::sleep(PASTE_SETTLE).await;
      }
      if !write_batch(&key, &typing, w, true) {
        return;
      }
    }
    tokio::time::sleep(settle).await;
    if !write_batch(&key, &typing, "\r".into(), false) {
      return;
    }
    for k in now {
      tokio::time::sleep(PASTE_SETTLE).await;
      if !write_batch(&key, &typing, (*k).into(), false) {
        return;
      }
    }
  });
}

// The typing lock doubles as a generation token. Check and enqueue under the
// same session lock as interrupt: an old task can never write after Esc, even
// if a new send or a replacement process has already reused this pane key.
fn write_batch(key: &str, typing: &Arc<tokio::sync::Mutex<()>>, data: String, paste: bool) -> bool {
  let Some(s) = get(key) else { return false };
  let mut st = lock(&s);
  if st.dead || st.parked || !Arc::ptr_eq(&st.typing, typing) {
    return false;
  }
  if paste {
    let lines = st.draft_lines.unwrap_or(0).max(1) + data.bytes().filter(|&c| c == b'\n').count();
    st.draft_lines = Some(lines);
  } else {
    st.draft_lines = None;
  }
  crate::services::pty::write(key.to_string(), data);
  true
}

fn can_type(st: &Sess) -> bool {
  !st.waiting && st.perms.is_empty() && st.menu.is_none() && st.blocked.is_none()
    && !st.held && !st.terminal && st.compacting.is_none() && st.draft_lines.is_none()
    && st.after_escape.is_none() && st.terminal_interrupt.is_none()
}

pub fn send(key: &str, text: String, images: Vec<String>) {
  send_or_queue(key, text, images, false);
}

/// Only an explicit steer may enter an active turn. Decide and write
/// under one lock so a dialog cannot appear between the two checks.
pub fn steer(key: &str, text: String, images: Vec<String>) {
  send_or_queue(key, text, images, true);
}

fn send_or_queue(key: &str, text: String, images: Vec<String>, now: bool) {
  let Some(s) = get(key) else { return };
  let mut st = lock(&s);
  let images: Vec<String> = images.into_iter().filter(|p| attach::is_image(p) && std::path::Path::new(p).is_file()).collect();
  if st.dead || (text.trim().is_empty() && images.is_empty()) {
    return;
  }
  let m = Outgoing { text, images, now: false };
  st.last_active = Instant::now();
  if st.parked {
    // Back from idle: the same conversation in a new process, this
    // message first.
    st.dead = true;
    relaunch(&st, vec![m]);
    return;
  }
  if !st.ready || !can_type(&st) || (!now && (st.busy || !st.queue.is_empty())) {
    st.queue.push(m);
    // Said (state carries the count): a message held back here was on no
    // list the pane showed.
    emit_state(&st);
    return;
  }
  type_message(&mut st, Outgoing { now, ..m });
}

fn guard_restored_prompt(st: &mut Sess) {
  if let Some(prompt) = st.claude_prompt.take() {
    st.after_escape = Some(ClaudeReset { prompt, since: Instant::now(), attempts: 0 });
    st.ready = false;
    st.suggestion = None;
  }
}

fn finish_terminal_interrupt(st: &mut Sess) {
  guard_restored_prompt(st);
  st.unsent = None;
  if st.terminal_interrupt.is_some() {
    st.steered = Some(Instant::now());
  }
  finish_turn(st, None, None, true);
  st.stream.clear();
  emit_state(st);
}

fn terminal_stopped(st: &Sess, screen: &str) -> bool {
  if !st.busy || !st.terminal_interrupt.is_some_and(|at| at.elapsed() >= MENU_SETTLE) {
    return false;
  }
  !preview::interrupting(screen) && !screen.lines().rev().filter(|l| !l.trim().is_empty()).take(12)
    .any(|l| l.trim_start().starts_with("• Working") || l.trim() == "esc to interrupt")
}

/// Esc: what the CLI takes as "stop this turn". No Stop hook follows an
/// interrupt, so the turn is over as far as the view is concerned.
pub fn interrupt(key: &str) {
  let handoff = handoffs().remove(key).is_some();
  let Some(s) = get(key) else { return };
  let mut st = lock(&s);
  let queued = !st.queue.is_empty() || handoff;
  st.queue.clear();
  st.unsent = None;
  st.typing = Default::default();
  let draft = st.draft_lines.take();
  let lines = draft.unwrap_or(0);
  let running = st.turn_open || (st.busy && draft.is_none());
  // Esc in an idle CLI can open history. A message held for readiness or
  // still being pasted has no turn to interrupt.
  let can_write = !st.dead && !st.parked && st.blocked != Some("locked");
  if can_write && lines > 0 && !st.terminal {
    // Ctrl+U clears to line start, then removes a newline on the next press.
    // Large pastes are folded by the CLI. Ctrl+C clears the whole draft.
    crate::services::pty::write(key.to_string(), clear_paste(lines));
  }
  if can_write && running && !st.terminal && !st.waiting && st.perms.is_empty() && st.compacting.is_none() {
    guard_restored_prompt(&mut st);
  }
  if can_write && (running || st.waiting || !st.perms.is_empty() || st.compacting.is_some()) {
    crate::services::pty::write(key.to_string(), "\x1b".into());
  }
  if queued && !st.busy {
    emit_turn_done(&st, None, None, true);
  }
  if st.busy {
    finish_turn(&mut st, None, None, true);
  } else {
    // Not in a turn, but a card may still be up: it goes with the Esc, and
    // the page is told (a card left up answered into nothing).
    end_compact(&mut st);
    settle(&mut st, None);
  }
  // A pre-submit cancellation has no trace to suppress in the next turn.
  if running {
    st.steered = Some(Instant::now());
  }
  st.claude_prompt = None;
  st.stream.clear();
  st.last_active = Instant::now();
  // The preview is left for the page to draw out and clear (see 'settle').
  emit_state(&st);
}

// Read the selection at Enter, not from the last pump (it may be an
// arrow key behind). Never capture text typed into a terminal prompt.
fn track_terminal_pick(st: &mut Sess, data: &str, screen: impl FnOnce(&str) -> Option<String>) {
  if !st.terminal || st.codex.is_none() {
    return;
  }
  if matches!(data, "\x1b" | "\x03" | "\x1b[27u" | "\x1b[99;5u") {
    st.terminal_pick = None;
    return;
  }
  if !matches!(data, "\r" | "\n" | "\x1b[13u") {
    return;
  }
  let Some(screen) = screen(&st.key) else { return };
  if codex::bottom(&screen) != codex::Bottom::Away {
    return;
  }
  let form = codex::submit_form(&screen);
  let Some(mut m) = preview::codex_form(&screen) else { return };
  preview::two_columns(&mut m);
  if !form && !st.menu.as_ref().is_some_and(|old| old.title == m.title && old.options == m.options) {
    return;
  }
  if !m.options[m.selected].input {
    st.terminal_pick = Some((m, st.sent.last().cloned()));
  }
}

/// Raw keys for the CLI (Esc on a menu, a key the chat view has no card for).
pub fn keys(key: &str, data: String) {
  let Some(s) = get(key) else { return };
  let mut st = lock(&s);
  if !st.parked {
    st.last_active = Instant::now();
    st.menu_since = None;
    track_terminal_pick(&mut st, &data, crate::services::pty::screen_text);
    if st.terminal {
      if matches!(data.as_str(), "\x1b" | "\x03" | "\x1b[27u" | "\x1b[99;5u") {
        if !st.busy {
          st.terminal_interrupt = Some(Instant::now());
          st.ready = false;
        } else if st.blocked.is_none() && !st.waiting && st.compacting.is_none() {
          // Invalidate even an Enter still pending from a chat paste.
          st.typing = Default::default();
          st.draft_lines = None;
          st.terminal_interrupt = Some(Instant::now());
          st.ready = false;
          st.unsent = None;
          guard_restored_prompt(&mut st);
        }
      } else if !data.starts_with('\x1b') || data.starts_with("\x1b[200~") {
        // The person edited the restored text. Never clear their own draft.
        if let Some(reset) = &mut st.after_escape {
          reset.attempts = 2;
        }
      }
    }
    crate::services::pty::write(key.to_string(), data);
  }
}

/// Pick option `index` of the menu on screen (text: what to type into a
/// text option such as "Tell Claude what to change").
pub fn menu_pick(key: &str, index: usize, text: Option<String>) {
  let Some(s) = get(key) else { return };
  let mut st = lock(&s);
  let Some(m) = st.menu.take() else { return };
  if index >= m.options.len() {
    st.menu = Some(m);
    return;
  }
  st.terminal_pick = None;
  let keys = preview::menu_keys(m.selected, index, text.as_deref().filter(|_| m.options[index].input));
  st.last_active = Instant::now();
  st.menu_since = Some(Instant::now());
  emit_state(&st);
  let key = key.to_string();
  tauri::async_runtime::spawn(async move {
    if !keys.is_empty() {
      crate::services::pty::write(key.clone(), keys);
      tokio::time::sleep(PASTE_SETTLE).await;
    }
    crate::services::pty::write(key, "\r".into());
  });
}

/// The header picked another model and/or mode: applied by a restart at
/// the next turn boundary (life.rs). Never through /model, which would
/// change the person's global default.
pub fn reconfigure(key: &str, model: Option<String>, mode: Option<String>) {
  let Some(s) = get(key) else { return };
  let mut st = lock(&s);
  if let Some(m) = model {
    st.opts.model = Some(m).filter(|m| !m.is_empty());
  }
  if let Some(m) = mode {
    st.opts.permission_mode = Some(m).filter(|m| !m.is_empty());
    // What the hooks said belongs to the old process.
    st.mode = None;
  }
  if st.parked {
    // Nothing runs: the flags apply when the next message resumes it.
    emit_state(&st);
    return;
  }
  st.reconfigure = true;
  emit_state(&st);
}

/// Rename the conversation this pane runs: /rename typed into the CLI, so
/// it is the CLI that writes the title (it re-appends its own copy of the
/// title later, which a line written from outside would lose to).
pub fn rename(key: &str, title: &str) -> bool {
  let name: String = title.split_whitespace().collect::<Vec<_>>().join(" ");
  if name.is_empty() {
    return false;
  }
  let Some(s) = get(key) else { return false };
  let (parked, codex) = { let st = lock(&s); (st.parked, st.codex.is_some()) };
  if parked {
    return false;
  }
  // Codex 0.158 takes it the same way (verified: it lands in its
  // session_index.jsonl as the thread's name). Its rollout carries no
  // title line, so the name is put on the header here.
  send(key, format!("/rename {name}"), Vec::new());
  if codex {
    let mut st = lock(&s);
    st.store.ingest(&json!({ "type": "custom-title", "customTitle": name }).to_string());
  }
  true
}

/// Codex names a conversation itself after its first turn and keeps the
/// name (and one given with /rename) outside the rollout: picked up at the
/// turn boundaries.
fn codex_title(st: &mut Sess) {
  if st.codex.is_none() || st.session_id.is_empty() {
    return;
  }
  if let Some(n) = crate::services::agentcli::history::codex_name(&st.session_id) {
    st.store.ingest(&json!({ "type": "custom-title", "customTitle": n }).to_string());
  }
}

pub fn stop(key: &str) {
  handoffs().remove(key);
  let s = all().remove(key);
  if let Some(s) = s {
    let mut st = lock(&s);
    if !st.opts.is_codex() {
      crate::services::tools::forget_claude_models(st.opts.config_dir.as_deref());
    }
    st.dead = true;
    for p in st.perms.drain(..) {
      let _ = p.tx.send(Decision::Terminal);
    }
  }
  crate::services::pty::kill(key.to_string());
  attach::clear(key);
}

/// The terminal view took over (on) or gave the pty back (off). Off means
/// the wide size again: the terminal view resized it to its own.
pub fn set_terminal(key: &str, on: bool) {
  let Some(s) = get(key) else { return };
  let mut st = lock(&s);
  st.terminal = on;
  st.last_active = Instant::now();
  if on {
    // Going to the terminal view means answering in the CLI's own dialog from now
    // on. Any question or permission still waiting on the chat view goes back to
    // the CLI (the hook says nothing), and its card drops: a card left up for a
    // dialog that is no longer riven's would answer into nothing.
    for p in std::mem::take(&mut st.perms) {
      let _ = p.tx.send(Decision::Terminal);
      emit(&st.label, json!({ "key": key, "kind": "permissionDone", "id": p.id, "decision": "terminal" }));
    }
    st.waiting = false;
  } else {
    crate::services::pty::resize_now(key, COLS, ROWS);
  }
  emit_state(&st);
}

pub fn answer(key: &str, id: &str, decision: &str) {
  let Some(s) = get(key) else { return };
  let mut st = lock(&s);
  st.last_active = Instant::now();
  if let Some(i) = st.perms.iter().position(|p| p.id == id) {
    let p = st.perms.remove(i);
    let _ = p.tx.send(Decision::parse(decision));
  }
}

/// An AskUserQuestion answered from the chat view: `answers` maps question
/// text to a label, labels, or typed text. None declines (the TUI's own
/// picker takes over, reachable through the terminal view).
pub fn answer_question(key: &str, id: &str, answers: Option<Map<String, Value>>) {
  let Some(s) = get(key) else { return };
  let mut st = lock(&s);
  st.last_active = Instant::now();
  if let Some(i) = st.perms.iter().position(|p| p.id == id) {
    let p = st.perms.remove(i);
    let d = match answers {
      Some(a) => Decision::AllowWith(hooks::question_input(&p.input, &a)),
      None => Decision::Terminal,
    };
    let _ = p.tx.send(d);
  }
}

/// An image of a user message, for its thumbnail.
pub fn image(key: &str, uuid: &str, index: usize) -> Option<String> {
  let (path, record) = {
    let session = get(key)?;
    let st = lock(&session);
    let record = match &st.codex {
      Some(tr) => Some(*tr.image_records.get(uuid)?),
      None => None,
    };
    (st.tail.path.clone(), record)
  };
  if let Some(record) = record {
    return codex::image_at(&path, record, index);
  }
  if !transcript::is_uuid(uuid) {
    return None;
  }
  attach::image_in_transcript(&path, uuid, index)
}

pub fn on_pty_exit(key: &str, code: i32) {
  let Some(s) = all().remove(key) else { return };
  let mut st = lock(&s);
  if !st.opts.is_codex() {
    crate::services::tools::forget_claude_models(st.opts.config_dir.as_deref());
  }
  st.dead = true;
  if st.busy {
    emit_turn_done(&st, None, Some(format!("the CLI exited ({code})")), false);
  }
  st.busy = false;
  for p in st.perms.drain(..) {
    let _ = p.tx.send(Decision::Terminal);
  }
  emit(&st.label, json!({ "key": key, "kind": "exit", "code": code }));
  emit_state(&st);
}

pub fn shutdown() {
  let keys: Vec<String> = all().keys().cloned().collect();
  // Each pane's attachments go with it (stop).
  for k in keys {
    stop(&k);
  }
}

/// Whether a finished tool call (PostToolUse) is the one a card asked about:
/// the same input, or for a question the same questions (its input gains
/// `answers` on the way).
pub fn same_call(asked: &Value, done: &Value) -> bool {
  asked == done || asked.get("questions").is_some_and(|q| Some(q) == done.get("questions"))
}

// A card that is still up for a call the CLI has moved past (answered in the
// terminal view, or the turn ended): take it down and let its hook go.
// `call`: the tool and input that just finished; None: every card.
fn settle(st: &mut Sess, call: Option<(&str, &Value)>) {
  let before = st.perms.len();
  let (gone, keep): (Vec<Pending>, Vec<Pending>) =
    std::mem::take(&mut st.perms).into_iter().partition(|p| call.is_none_or(|(t, input)| p.tool == t && same_call(&p.input, input)));
  st.perms = keep;
  for p in gone {
    emit(&st.label, json!({ "key": st.key, "kind": "permissionDone", "id": p.id, "decision": "terminal" }));
    let _ = p.tx.send(Decision::Terminal);
  }
  if st.perms.len() != before && st.perms.is_empty() {
    st.waiting = false;
  }
}

/// Empty the pane: what it showed belongs to a conversation that is over.
fn wipe(st: &mut Sess) {
  st.store = Store::default();
  st.sent.clear();
  st.fresh = false;
  st.stream.clear();
  st.landed = None;
  st.preview = None;
  st.suggestion = None;
  emit(&st.label, json!({ "key": st.key, "kind": "items", "reset": true, "items": [] }));
}

/// POST /clichat?event=: a hook of a CLI chat session (the pane is in the
/// X-Riven-Pane header). Returns the status and an optional JSON body. Runs
/// on the connection's own thread, so a permission request may block here
/// until the person answers.
pub fn hook(pane: Option<&str>, agent: Option<&str>, event: &str, body: &str) -> (u16, Option<String>) {
  let Some(pane) = pane.filter(|p| !p.is_empty()) else { return (204, None) };
  // What a terminal agent's hooks feed (activity, notifications, the
  // changes timeline) runs for this pane as well.
  if hooks::forwarded(event) {
    let who = if agent == Some("codex") { "&agent=codex" } else { "" };
    if let Ok(url) = url::Url::parse(&format!("http://127.0.0.1/hook?pane={}&event={event}{who}", urlencode(pane))) {
      let (_res, after) = crate::services::mcp::hooks::handle(&url, body);
      if let Some(after) = after {
        after();
      }
    }
  }
  let Some(s) = get(pane) else { return (204, None) };
  session_hook(&s, pane, event, body)
}

// The hook as the session takes it (apart from what every agent pane's
// hooks feed, above).
fn session_hook(s: &Arc<Mutex<Sess>>, pane: &str, event: &str, body: &str) -> (u16, Option<String>) {
  let payload: Value = serde_json::from_str(body).unwrap_or(Value::Null);
  let mut st = lock(s);
  st.last_active = Instant::now();
  // Subagent hooks (agent_id set) describe the subagent's tools, not the
  // main conversation's state.
  let sub = payload.get("agent_id").is_some_and(|a| !a.is_null());
  if !sub {
    // The CLI is saying something: it took the message, and a turn the
    // transcript closed is either going on or about to be closed here.
    st.awaiting = None;
    st.turn_ended = None;
  }
  // (Codex reports "default" whatever its sandbox: the pane's own pick is
  // the mode there.)
  if let Some(m) = payload.get("permission_mode").and_then(Value::as_str).filter(|_| !sub && st.codex.is_none()) {
    if st.mode.as_deref() != Some(m) {
      st.mode = Some(m.to_string());
      emit_state(&st);
    }
  }
  // Claude: /clear (and /resume inside the CLI) ends the conversation and goes
  // on in a NEW one, with a new id and a new transcript file. Nothing announces
  // it (SessionStart does not reach http hooks), but every hook after it
  // carries the new id. Without following it the pane kept showing the old
  // conversation and never saw what was said next.
  //
  // Only a turn's opening hook is followed. A CLI that is being replaced
  // (another conversation picked, a restart) still sends its SessionEnd, with
  // ITS id, after the new process has taken the pane: following that put the
  // pane back on the conversation it had just left, or on nothing at all.
  if st.codex.is_none() && !sub && event == "UserPromptSubmit" {
    let id = payload.get("session_id").and_then(Value::as_str).filter(|i| transcript::is_uuid(i));
    if let Some(id) = id.filter(|i| !st.session_id.is_empty() && *i != st.session_id) {
      let path = payload
        .get("transcript_path")
        .and_then(Value::as_str)
        .map(PathBuf::from)
        .filter(|p| p.file_name().is_some_and(|n| n.to_string_lossy().starts_with(id)))
        .unwrap_or_else(|| transcript::transcript_path(&st.opts.cwd, st.opts.config_dir.as_deref(), id));
      st.session_id = id.to_string();
      st.agents = agents::Agents::new(&path);
      st.tail = Tail::new(path);
      wipe(&mut st);
      emit_state(&st);
    }
  }
  let tool = payload.get("tool_name").and_then(Value::as_str).unwrap_or("").to_string();
  match event {
    // /clear: the conversation on screen is over the moment it is run, before
    // anything is said in the new one.
    "SessionEnd" if !sub && st.codex.is_none() && payload.get("reason").and_then(Value::as_str) == Some("clear") => {
      st.busy = false;
      st.turn_open = false;
      st.queued = 0;
      st.handoff = None;
      end_compact(&mut st);
      st.waiting = false;
      st.plan = None;
      settle(&mut st, None);
      wipe(&mut st);
      emit_state(&st);
    }
    // A subagent's prompt is not the pane's turn.
    // A submit hook can cross the Esc that cancelled this exact paste.
    "UserPromptSubmit" if !sub && st.after_escape.is_some() && !st.terminal => {}
    "UserPromptSubmit" if !sub => {
      if st.terminal {
        // A manual resubmission supersedes the interrupted turn.
        if st.terminal_interrupt.is_some() && st.busy {
          finish_terminal_interrupt(&mut st);
        }
        st.terminal_interrupt = None;
        st.after_escape = None;
        if st.codex.is_none() {
          if let Some(prompt) = payload.get("prompt").and_then(Value::as_str) {
            st.claude_prompt = Some(ClaudePrompt::from_text(&transcript::unwrap_pastes(prompt), false));
          }
        }
      }
      // A message sent while a reply streams: that reply stays on screen, its
      // preview and landed state with it (the page settles it). A new turn starts clean.
      if !st.busy {
        st.stream.clear();
        st.landed = None;
        st.preview = None;
      }
      // Taken while a turn runs: the CLI holds it, and may run it as a turn of
      // its own after this one, without saying so again (see Stop).
      if st.turn_open {
        st.queued += 1;
      } else {
        st.turn_open = true;
      }
      st.busy = true;
      st.waiting = false;
      st.reply_landed = false;
      st.unsent = None;
      emit_state(&st);
      // The pane's team, as context for this turn: it costs no turn of its own
      // and is never out of date, where a briefing message was both.
      if st.codex.is_none() {
        if let Some(text) = context_for(pane) {
          let out = json!({ "hookSpecificOutput": { "hookEventName": "UserPromptSubmit", "additionalContext": text } });
          return (200, Some(out.to_string()));
        }
      }
    }
    // Only the pane's own turn. (Any other SessionEnd is a process on its way
    // out: the pty's exit says so, and one from a CLI that was just replaced
    // must not end the turn of the process that took its place.)
    "Stop" | "StopFailure" if !sub => {
      let reply = payload.get("last_assistant_message").and_then(Value::as_str).map(str::to_string);
      let error = (event == "StopFailure").then(|| payload.get("error").map(|e| e.to_string()).unwrap_or_else(|| "turn failed".into()));
      // The transcript may still be a line behind the hook: read it first.
      pump_transcript(&mut st);
      if let Some(bg) = payload.get("background_tasks").and_then(Value::as_array) {
        st.background = bg.clone();
      }
      if event == "Stop" && st.queued > 0 && st.handoff.is_none() {
        // A prompt taken during this turn is still with the CLI. If it was
        // not handed to the model on the way, it starts a turn of its own
        // right now, and nothing announces it: the pane went idle over a CLI
        // hard at work, with no "working", no stream, and this turn's answer
        // given to whoever was waiting for that one. The transcript tells
        // which it is within a moment (pump); busy until then.
        let mark = st.store.branch().len();
        st.handoff = Some((Instant::now(), mark, reply));
        st.stream.clear();
        emit_state(&st);
      } else {
        finish_turn(&mut st, reply, error.clone(), false);
        codex_title(&mut st);
        emit_state(&st);
        if let Some(msg) = error {
          emit(&st.label, json!({ "key": pane, "kind": "notice", "level": "error", "text": msg }));
        }
      }
      st.background.retain(background::running);
    }
    "Notification" => {
      let kind = payload.get("notification_type").and_then(Value::as_str);
      if hooks::notification_waits(kind) {
        st.waiting = true;
        emit_state(&st);
      }
      let text = payload.get("message").and_then(Value::as_str).unwrap_or("");
      let level = if kind == Some("idle_prompt") { "idle" } else { "waiting" };
      emit(&st.label, json!({ "key": pane, "kind": "notice", "level": level, "text": text }));
    }
    // The reply as it is written (stream.rs), sent on at once: the hook is
    // the preview, not something the next tick picks up. A subagent's text
    // is not this conversation's reply.
    "MessageDisplay" if !sub => {
      let id = payload.get("message_id").and_then(Value::as_str).unwrap_or("");
      let index = payload.get("index").and_then(Value::as_u64).unwrap_or(1);
      let delta = payload.get("delta").and_then(Value::as_str).unwrap_or("");
      let text = st.stream.delta(id, index, delta).map(str::to_string);
      if st.busy && text.is_some() {
        set_preview(&mut st, text);
      }
    }
    // A compaction takes a minute or more and says nothing meanwhile. /compact
    // is not a prompt (no UserPromptSubmit, no Stop), so nothing else marks the
    // pane as working: it looked idle, and took messages the CLI then held.
    "PreCompact" if !sub => {
      st.compacting = Some(Instant::now());
      if !st.busy {
        st.busy = true;
        st.compact_own = true;
        st.waiting = false;
        // Nothing is being said: keep the screen's old reply out of the preview.
        st.reply_landed = true;
        st.stream.clear();
        st.preview = None;
      }
      emit_state(&st);
    }
    "PostCompact" if !sub => {
      if end_compact(&mut st) {
        pump_transcript(&mut st);
        emit_state(&st);
      }
    }
    "PreToolUse" if !sub && hooks::is_plan(&tool) => {
      st.plan = payload.pointer("/tool_input/plan").and_then(Value::as_str).map(str::to_string);
      emit_state(&st);
    }
    // A subagent's calls too: its permission cards are this pane's, and one
    // answered in the terminal view was otherwise left up until the turn ended.
    "PostToolUse" | "PostToolUseFailure" | "PermissionDenied" => {
      let input = payload.get("tool_input").cloned().unwrap_or(Value::Null);
      settle(&mut st, Some((&tool, &input)));
      if !sub && hooks::is_plan(&tool) {
        st.plan = None;
      }
      emit_state(&st);
    }
    "PermissionRequest" if hooks::is_plan(&tool) => {
      // The CLI ignores a hook's answer here; its approval menu is drawn by
      // the chat view from the screen (and the plan from PreToolUse).
      if st.plan.is_none() {
        st.plan = payload.pointer("/tool_input/plan").and_then(Value::as_str).map(str::to_string);
      }
      emit_state(&st);
    }
    // riven's own tools get no card from the CLI: the risky ones are asked
    // about where they run (mcp::asks_first), in every CLI and every mode.
    // Claude Code has riven's server on its allow list; Codex has no such
    // list, so it asked for every riven_agents and riven_open_file a chat
    // made, and a pane working with another agent stopped at each step.
    "PermissionRequest" if st.codex.is_some() && crate::services::mcp::is_riven_tool(&tool) => {
      return (200, hooks::permission_answer(Decision::Allow).map(|v| v.to_string()));
    }
    // The terminal view is up: the person answers in the CLI's own dialog, which
    // they are looking at. A card opened now would be answered there too, and
    // then sit in the chat view asking a question that is already settled.
    "PermissionRequest" if st.terminal => {
      return (204, None);
    }
    "PermissionRequest" => {
      let id = crate::services::util::uuid();
      let (tx, rx) = mpsc::channel();
      let ask = if hooks::is_question(&tool) { Ask::Question } else { Ask::Permission };
      let p = Pending { id: id.clone(), ask, tool, input: payload.get("tool_input").cloned().unwrap_or(Value::Null), tx };
      emit_ask(&st, &p);
      st.perms.push(p);
      st.waiting = true;
      emit_state(&st);
      drop(st);
      let d = rx.recv_timeout(Duration::from_secs(hooks::PERMISSION_TIMEOUT_SECS)).unwrap_or(Decision::Terminal);
      let mut st = lock(s);
      let was_open = st.perms.iter().any(|p| p.id == id);
      st.perms.retain(|p| p.id != id);
      st.waiting = !st.perms.is_empty();
      let name = match &d {
        Decision::Allow | Decision::AllowWith(_) => "allow",
        Decision::Deny => "deny",
        Decision::Cancel => "cancel",
        Decision::Terminal => "terminal",
      };
      if was_open || name != "terminal" {
        emit(&st.label, json!({ "key": pane, "kind": "permissionDone", "id": id, "decision": name }));
      }
      emit_state(&st);
      return match hooks::permission_answer(d) {
        Some(v) => (200, Some(v.to_string())),
        None => (204, None),
      };
    }
    _ => {}
  }
  // Codex: a new conversation (or a fork) learns its id here.
  if st.codex.is_some() && !sub {
    if let Some(id) = payload.get("session_id").and_then(Value::as_str).filter(|i| transcript::is_uuid(i)) {
      if st.session_id != id {
        // Not the first id of a new conversation: the TUI went over to
        // another one by itself (its /resume, /new, /fork, or a row picked
        // in the Agent command center). The pane follows, and says so: a
        // team member that turns into another conversation without a word
        // kept its name and answered as someone else.
        let switched = !st.session_id.is_empty();
        st.session_id = id.to_string();
        // What was waiting for the input line was written for the
        // conversation that was here: not typed into this one.
        let dropped = switched && !st.queue.is_empty();
        if dropped {
          st.queue.clear();
        }
        emit_state(&st);
        if switched {
          let name = crate::services::agentcli::history::codex_name(id).unwrap_or_default();
          emit(&st.label, json!({ "key": pane, "kind": "notice", "level": "switched", "text": name }));
        }
        if dropped {
          emit(&st.label, json!({ "key": pane, "kind": "notice", "level": "unsent", "text": "a waiting message was dropped: the pane moved to another conversation" }));
        }
      }
    }
  }
  // The CLI reports where it actually writes the transcript.
  if let Some(p) = payload.get("transcript_path").and_then(Value::as_str) {
    let p = PathBuf::from(p);
    let named = |n: &std::ffi::OsStr| {
      let n = n.to_string_lossy();
      !st.session_id.is_empty() && if st.codex.is_some() { n.contains(&st.session_id) } else { n.starts_with(&st.session_id) }
    };
    if p != st.tail.path && p.file_name().is_some_and(named) {
      if let Some(tr) = st.codex.as_mut() {
        *tr = codex::Translator::default();
      }
      st.agents = agents::Agents::new(&p);
      st.tail = Tail::new(p);
      st.store = Store::default();
      st.sent.clear();
      st.fresh = true;
      // A resumed Codex conversation keeps the name it had.
      codex_title(&mut st);
    }
  }
  (204, None)
}

fn urlencode(s: &str) -> String {
  s.bytes()
    .map(|b| if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.') { (b as char).to_string() } else { format!("%{b:02X}") })
    .collect()
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn the_input_box_holding_the_typed_message_is_told_from_anything_else() {
    // A long paste and an image are folded by the CLI.
    assert!(holds_message("[Pasted text #1 +40 lines]", "첫 줄", 900));
    assert!(holds_message("see [Image #1]", "", 0));
    // Codex gives the paste's length: a paste of another length is not it.
    assert!(holds_message("[Pasted Content 1499 chars]", "word word", 1500));
    assert!(!holds_message("[Pasted Content 320 chars]", "word word", 1500));
    // A short message is shown as typed (maybe cut by the box's width).
    assert!(holds_message("fix the build and", &message_head("fix the build and push\nmore"), 27));
    assert!(holds_message("한글 메시지입니다", &message_head("  한글 메시지입니다  "), 9));
    // A suggestion the CLI put there, or a single stray character, is not it.
    assert!(!holds_message("run the tests", &message_head("fix the build"), 13));
    assert!(!holds_message("f", &message_head("fix the build"), 13));
  }

  #[test]
  fn command_lines() {
    let o = StartOpts { cwd: "/w".into(), model: Some("haiku".into()), permission_mode: Some("acceptEdits".into()), ..Default::default() };
    let flags = Flags { mcp: true, prompt: true, allowed: Some("Read,Bash,mcp__riven".into()) };
    let c = command_line(Some("/bin/cl aude"), &flags, "/s/x.json", &o, "id-1", None, false);
    assert_eq!(
      c,
      "'/bin/cl aude' --mcp-config \"$RIVEN_MCP_CONFIG\" --append-system-prompt \"$RIVEN_CLICHAT_PROMPT\" --allowedTools 'Read,Bash,mcp__riven' --settings '/s/x.json' --model 'haiku' --permission-mode 'acceptEdits' --session-id 'id-1'"
    );
    let none = Flags::default();
    let r = command_line(None, &none, "/s", &StartOpts { model: Some("default".into()), ..Default::default() }, "id", Some("id"), false);
    assert_eq!(r, "claude --settings '/s' --resume 'id'");
    // A custom agent.
    let a = StartOpts { agent: Some("rev iewer".into()), ..Default::default() };
    assert_eq!(command_line(None, &none, "/s", &a, "id", None, false), "claude --settings '/s' --agent 'rev iewer' --session-id 'id'");
    // A fork names its new id; "default" is spelled the way 2.1.330 takes it.
    let f = command_line(None, &none, "/s", &StartOpts { permission_mode: Some("default".into()), ..Default::default() }, "new", Some("old"), true);
    assert_eq!(f, "claude --settings '/s' --permission-mode 'manual' --resume 'old' --fork-session --session-id 'new'");
    assert_eq!(urlencode("chat-1 x"), "chat-1%20x");
  }

  #[test]
  fn appended_prompt() {
    assert_eq!(system_prompt(Some("tools"), Some("  be brief ")).as_deref(), Some("tools\n\n# 사용자 지정 지침\nbe brief"));
    assert_eq!(system_prompt(None, Some("x")).as_deref(), Some("# 사용자 지정 지침\nx"));
    assert_eq!(system_prompt(Some(" "), Some("")), None);
  }

  #[test]
  fn finished_calls_match_their_cards() {
    let q = json!({ "questions": [{ "question": "Which fruit?" }] });
    let done = json!({ "questions": [{ "question": "Which fruit?" }], "answers": { "Which fruit?": "Banana" } });
    assert!(same_call(&q, &done));
    assert!(same_call(&json!({ "command": "ls" }), &json!({ "command": "ls" })));
    assert!(!same_call(&json!({ "command": "ls" }), &json!({ "command": "rm x" })));
  }

  #[test]
  fn message_keystrokes() {
    let (w, cmd) = message_writes(&Outgoing { text: "hi\r\nthere".into(), ..Default::default() });
    assert_eq!((w, cmd), (vec!["\x1b[200~hi\nthere\x1b[201~".to_string()], false));
    let (w, cmd) = message_writes(&Outgoing { text: "/rename x".into(), ..Default::default() });
    assert_eq!((w, cmd), (vec!["/rename x".to_string()], true));
    // Images: each path is a paste of its own after the text (the CLI turns
    // a pasted image path into [Image #N]); a slash command with an image
    // is just text.
    let (w, cmd) = message_writes(&Outgoing { text: "/what is this".into(), images: vec!["/t/a b.png".into()], ..Default::default() });
    assert_eq!(w, vec!["\x1b[200~/what is this \x1b[201~".to_string(), "\x1b[200~/t/a b.png\x1b[201~".to_string()]);
    assert!(!cmd);
    let (w, _) = message_writes(&Outgoing { text: "  ".into(), images: vec!["/t/x.png".into()], ..Default::default() });
    assert_eq!(w, vec!["\x1b[200~/t/x.png\x1b[201~".to_string()]);
    assert!(message_writes(&Outgoing::default()).0.is_empty());
  }
}

#[cfg(test)]
mod preview_pick_tests {
  use super::*;

  #[test]
  fn a_shown_preview_only_grows() {
    assert_eq!(pick_preview(None, Some("Hel".into())).as_deref(), Some("Hel"));
    assert_eq!(pick_preview(Some("Hel"), Some("Hello".into())).as_deref(), Some("Hello"));
    assert_eq!(pick_preview(Some("이미 보인 내용"), Some("이미 보인".into())).as_deref(), Some("이미 보인 내용"));
    // A different text (the last reply still on screen, a menu) does not replace it.
    assert_eq!(pick_preview(Some("Hello"), Some("Earlier answer".into())), None);
    assert_eq!(pick_preview(Some("Hello"), None), None);
    // The line being written is redrawn (a backtick drawn, then gone): the
    // lines before it stand, so this is the same reply further along.
    assert_eq!(pick_preview(Some("# Notes\n\n- one\nThe `"), Some("# Notes\n\n- one\nThe ls output".into())).as_deref(), Some("# Notes\n\n- one\nThe ls output"));
    // Another text from near its start: not this reply.
    assert_eq!(pick_preview(Some("# Notes\n\n- one\nThe `"), Some("# Other\n\n- one\nThe ls".into())), None);
    // A line two up laid out again once the next one filled: still this reply.
    assert_eq!(pick_preview(Some("# Notes\n\n- one and a half\n- two is `\nThe"), Some("# Notes\n\n- one and a half\n- two is code here\nThe rest".into())).map(|t| t.len()), Some(53));
    assert_eq!(pick_preview(Some("The `"), Some("The ls output".into())).as_deref(), Some("The ls output"));
    // The landed message laid out again is itself; a longer answer that
    // starts like a short landed one is not.
    assert!(same_copy("# Notes\n- one\nThe rest of it", "# Notes\n\n- one\nThe rest of it."));
    assert!(!same_copy("Review results", "Review targets are the three files changed in this branch, starting with"));
    // The filter itself: a short landed message does not claim the answer
    // that begins with it; a long one cut short is still itself.
    let next = format!("Review results are as follows: {}", "the three files changed in this branch were read in full. ".repeat(5));
    assert!(!shows_landed("Review results", &next));
    // More of a short one, read a moment early when it landed.
    assert!(shows_landed("I'll run the com", "I'll run the command and then write up what it shows."));
    let long = "The collaboration note describes what happens when a lead agent starts a discussion with two reviewers and waits.";
    assert!(shows_landed(&long[..90], long) && shows_landed(long, long));
    // The blank line after a list is drawn in once the paragraph starts.
    assert!(pick_preview(Some("# T\n- a\n- b\nThe long paragraph that follows the list here"), Some("# T\n- a\n- b\n\nThe long paragraph that follows the list here and on".into())).is_some());
  }

  fn user(k: &str) -> Item {
    Item::User { key: k.into(), text: "next".into(), command: None, images: 0 }
  }
  fn text(k: &str, t: &str) -> Item {
    Item::Text { key: k.into(), msg_id: "m".into(), text: t.into() }
  }

  // What follows a Stop that came with a prompt queued, as 2.1.337 wrote it
  // in the live probe: the turn's reply and its duration, then the queued
  // prompt as a record of its own when it runs on as a turn.
  #[test]
  fn a_queued_prompt_running_on_is_told_from_the_end_of_the_turn() {
    let end = Item::TurnEnd { key: "e".into(), duration_ms: 1 };
    let usage = Item::Usage { key: "u".into(), msg_id: "m".into(), model: "x".into(), input: 1, cache_write: 0, cache_read: 0, output: 1 };
    assert!(!opens_turn(&[text("t", "the essay"), usage.clone(), end.clone()]));
    assert!(opens_turn(&[text("t", "the essay"), usage, end.clone(), user("q")]));
    // A background task's result is a turn nobody typed.
    assert!(opens_turn(&[end.clone(), Item::Note { key: "n".into(), level: "task".into(), text: "done".into() }]));
    assert!(!opens_turn(&[end, Item::Note { key: "n".into(), level: "command".into(), text: "x".into() }]));
  }

  #[test]
  fn the_newest_replies_are_what_a_stream_is_matched_against() {
    let items: Vec<Item> = (0..6).map(|i| text(&i.to_string(), &format!("reply {i}"))).chain([user("u")]).collect();
    assert_eq!(recent_texts(&items), ["reply 2", "reply 3", "reply 4", "reply 5"]);
    assert!(recent_texts(&[user("u")]).is_empty());
  }
}
