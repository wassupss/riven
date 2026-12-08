// riven's own MCP tool server: the tools agents get (open file,
// panels, browser, notes, agents, DB, ...) over Streamable-HTTP on a loopback
// port, plus the agent hook route on the same port.
//
// Every agent riven starts (a chat pane's CLI, or a CLI typed in a riven
// terminal) gets a URL that names its pane and a per-run token; nothing is
// written into the user's CLI configs. A tools/call is done by the app page
// (Rust sends 'mcp:invoke', the page answers 'mcp:result'), except the tools
// whose engine is still Node (the HTTP request): it goes to Node on the
// control line ('mcpTool', answered with 'mcp.toolResult'). The DB tools run
// here (services/db/engine.rs).
//
// The tool catalog and the tool prompt are not written here: catalog.json is
// generated from tauri/catalog/tools.ts by tauri/build.mjs, so the app and
// Tauri builds offer agents the same tools, schemas, descriptions and prompt.
//
// Why a hand-rolled HTTP server (http.rs) and not rmcp + axum: the Node one
// was hand-rolled too (JSON responses only, no SSE leg: a tools-only server
// never needs it, verified against both CLIs), it is ~300 lines, and nothing
// in this process compiles hyper today. rmcp's streamable-http server would
// bring axum, hyper, tower and an SSE stack for the same 6 methods, and its
// session handling differs from what agents saw so far (one Mcp-Session-Id
// for the whole run, notifications answered 202, a cancelled call answered
// in words).

mod http;
pub mod hooks;
pub(crate) mod shim;

use crate::services::util;
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::net::TcpStream;
use std::sync::{mpsc, Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

/// How long riven waits on a tool call that needs a person (the confirm prompt). Agents
/// are told to wait as long (MCP_TOOL_TIMEOUT, the server's `timeout`).
pub const REQUEST_TIMEOUT_MS: u64 = 1_800_000;
/// (Which of them ask the person first: asks_first.)
pub const TOOL_PREFIX: &str = "mcp__riven";

const RELOADED: &str = "riven: the app reloaded before this could be answered \u{2014} ask again if you still need it.";
const CANCELLED: &str = "riven: the caller cancelled this request";
const TIMED_OUT: &str = "riven: timed out waiting for the user";
const NO_WINDOW: &str = "riven: no window available";

static APP: OnceLock<AppHandle> = OnceLock::new();

// ---- the server -------------------------------------------------------------------

struct Server {
  base: Option<String>,
  // Random per run and only ever handed to processes riven spawns (or shells
  // riven opens), so a config copied elsewhere cannot drive this app after a
  // restart.
  token: String,
  session: String,
}

static SERVER: OnceLock<Server> = OnceLock::new();

fn server() -> &'static Server {
  SERVER.get_or_init(|| {
    let base = http::listen().map(|port| format!("http://127.0.0.1:{port}"));
    if base.is_none() {
      eprintln!("[mcp] loopback server failed to listen; agents run without riven's tools and hooks");
    }
    Server { base, token: util::uuid(), session: util::uuid() }
  })
}

/// Start the server (before any terminal or chat pane can ask for its URL)
/// and write the zsh shim.
pub fn init(app: &AppHandle) {
  let _ = APP.set(app.clone());
  server();
  shim::setup();
}

pub fn base_url() -> Option<&'static str> {
  server().base.as_deref()
}

pub fn token() -> &'static str {
  &server().token
}

// ---- the catalog --------------------------------------------------------------------

struct Tool {
  name: String,
  def: Value,
  implemented: bool,
  advertised: bool,
}

struct Catalog {
  tools: Vec<Tool>,
  head: String,
  lines: Vec<(Vec<String>, String)>,
}

fn catalog() -> &'static Catalog {
  static C: OnceLock<Catalog> = OnceLock::new();
  C.get_or_init(|| {
    let v: Value = serde_json::from_str(include_str!("catalog.json")).expect("mcp catalog.json");
    let tools = v["tools"]
      .as_array()
      .map(|a| {
        a.iter()
          .map(|t| Tool {
            name: t["name"].as_str().unwrap_or("").to_string(),
            def: json!({ "name": t["name"], "description": t["description"], "inputSchema": t["inputSchema"] }),
            implemented: t["implemented"].as_bool().unwrap_or(false),
            advertised: t["advertised"].as_bool().unwrap_or(true),
          })
          .collect()
      })
      .unwrap_or_default();
    let lines = v["promptLines"]
      .as_array()
      .map(|a| {
        a.iter()
          .map(|l| {
            let tools = l[0].as_array().map(|x| x.iter().filter_map(Value::as_str).map(str::to_string).collect()).unwrap_or_default();
            (tools, l[1].as_str().unwrap_or("").to_string())
          })
          .collect()
      })
      .unwrap_or_default();
    Catalog { tools, head: v["promptHead"].as_str().unwrap_or("").to_string(), lines }
  })
}

fn tool(name: &str) -> Option<&'static Tool> {
  catalog().tools.iter().find(|t| t.name == name)
}

/// Tool names this build can service, as advertised to agents.
/// riven's tools that act inside riven and nowhere else (panes, notes, other
/// agents, reading a page or a table): the ones an agent may call without the
/// person being asked. Each by name, no families: a tool added later is asked
/// about until it is put here on purpose. riven_db_execute is here because it
/// asks for itself, with the SQL (db_call).
fn stays_inside(name: &str) -> bool {
  const NAMES: &[&str] = &[
    "open_file", "panels", "open_panel", "close_panel", "workspaces", "open_workspace", "add_root", "remove_root", "screenshot",
    "browser_tab", "browser_state", "browser_read", "browser_wait", "browser_scroll", "browser_logs",
    "agents", "ask_agent", "ask_agents", "start_pipeline",
    "db_connections", "db_browse", "db_describe", "db_query", "db_execute",
    "goal_start", "goal_state", "goal_post", "goal_round", "goal_finish",
    "group_add_agent", "group_remove_agent", "group_broadcast", "group_delete",
    "team_tasks", "team_update",
    "note_list", "note_read", "note_write", "note_append",
  ];
  name.strip_prefix("riven_").is_some_and(|n| NAMES.contains(&n))
}

/// Whether this call waits for the person's word first. Everything that
/// reaches outside riven or writes a file does: an HTTP request, a page
/// opened or acted on in the browser (it carries the person's logins), a
/// file written to the repository.
///
/// Asked HERE, where the tool runs, and not by the CLI's own permission
/// prompt. MEASURED 2026-12-08 in the app: a Claude Code chat in auto mode
/// ran riven_api_request with no prompt at all, because that mode never
/// raises one; an agent in a terminal, or one that allowed the server for
/// its session, is the same. The CLIs are told riven's tools need no prompt
/// of theirs (is_riven_tool) so the person is asked once, not twice.
pub fn asks_first(name: &str, args: &Value) -> bool {
  // Given at all, whatever its type: the page turns a number or a list into
  // text and uses it (mcpTools.ts `s`), so only a string counting here let a
  // URL through unasked when it was sent as anything else.
  let given = |k: &str| match args.get(k) {
    None | Some(Value::Null) => false,
    Some(Value::String(v)) => !v.trim().is_empty(),
    Some(_) => true,
  };
  match name {
    // A pane is riven's own; a URL loaded in it is not. A command for a new
    // terminal is asked about by the page (mcpTools.ts openPanel), which
    // shows the command and lets a known agent CLI start outright: asking
    // here as well asked twice for one run.
    "riven_open_panel" => given("url"),
    "riven_screenshot" => given("url"),
    _ => !stays_inside(name),
  }
}

/// A tool of riven's server as a CLI names it ("mcp__riven__riven_agents").
pub fn is_riven_tool(tool: &str) -> bool {
  tool.strip_prefix(TOOL_PREFIX).is_some_and(|t| t.starts_with("__"))
}

const ALLOW: &str = "허용";

/// What the person is shown under the question: what the tool was given.
fn approval_detail(name: &str, args: &Value) -> String {
  let detail = match name {
    "riven_api_request" => format!(
      "{} {}",
      args.get("method").and_then(Value::as_str).unwrap_or("GET"),
      args.get("url").and_then(Value::as_str).unwrap_or("")
    ),
    _ => args.to_string(),
  };
  let detail: String = if detail.chars().count() > 600 { detail.chars().take(600).chain("…".chars()).collect() } else { detail };
  detail
}

pub fn implemented_tool_names() -> Vec<String> {
  catalog().tools.iter().filter(|t| t.implemented && t.advertised).map(|t| t.name.clone()).collect()
}

fn tool_defs(enabled: Option<&HashSet<String>>) -> Vec<&'static Tool> {
  catalog().tools.iter().filter(|t| t.implemented && t.advertised && enabled.is_none_or(|e| e.contains(&t.name))).collect()
}

/// The MCP endpoint for one pane: the pane attributes calls to its
/// workspace, and `tools` narrows what the agent is offered. None when there
/// is nothing to offer.
pub fn pane_url(enabled: Option<&[String]>, pane: Option<&str>) -> Option<String> {
  let base = base_url()?;
  let allow: Option<HashSet<String>> = enabled.map(|e| e.iter().cloned().collect());
  let defs = tool_defs(allow.as_ref());
  if defs.is_empty() {
    return None;
  }
  let mut url = url::Url::parse(&format!("{base}/mcp")).ok()?;
  {
    let mut q = url.query_pairs_mut();
    if let Some(p) = pane.filter(|p| !p.is_empty()) {
      q.append_pair("pane", p);
    }
    if allow.is_some() {
      q.append_pair("tools", &defs.iter().map(|t| t.name.as_str()).collect::<Vec<_>>().join(","));
    }
  }
  Some(url.to_string())
}

/// The --mcp-config value for one agent: inline JSON, nothing on disk.
pub fn config_json(enabled: Option<&[String]>, pane: Option<&str>) -> Option<String> {
  let url = pane_url(enabled, pane)?;
  Some(
    json!({
      "mcpServers": {
        "riven": {
          "type": "http",
          "url": url,
          "headers": { "Authorization": format!("Bearer {}", token()) },
          // How long the CLI lets a call to THIS server go silent: the confirm prompt is
          // silent while a person thinks, and Claude Code's own idle timeout
          // (5 minutes) would cut it.
          "timeout": REQUEST_TIMEOUT_MS
        }
      }
    })
    .to_string(),
  )
}

/// The tool prompt (--append-system-prompt / developer_instructions): one
/// line per area, only for the areas this agent is offered.
pub fn system_prompt(enabled: &[String]) -> String {
  let on: HashSet<&str> = enabled.iter().map(String::as_str).collect();
  let c = catalog();
  let lines: Vec<&str> = c.lines.iter().filter(|(tools, _)| tools.iter().any(|t| on.contains(t.as_str()))).map(|(_, l)| l.as_str()).collect();
  if lines.is_empty() {
    return String::new();
  }
  std::iter::once(c.head.as_str()).chain(lines).collect::<Vec<_>>().join("\n")
}

/// Env every agent riven spawns gets: the CLI's own tool timeout is far
/// shorter than the 30 minutes riven waits on a person.
pub fn agent_env() -> [(&'static str, String); 1] {
  [("MCP_TOOL_TIMEOUT", REQUEST_TIMEOUT_MS.to_string())]
}

// ---- what agents are started with ------------------------------------------------------

/// riven's part of a terminal's environment (services/pty adds the login
/// PATH, TERM, CLAUDE_CONFIG_DIR, a UTF-8 locale): the zsh shim that gives a
/// typed `claude`/`codex` riven's tools and hooks, and the hook env.
pub async fn pty_env(key: &str) -> HashMap<String, String> {
  let mut env = HashMap::new();
  let zsh = std::env::var("SHELL").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "/bin/zsh".into()).ends_with("zsh");
  let names = implemented_tool_names();
  let mcp_config = if shim::ready() && zsh { config_json(Some(&names), Some(key)) } else { None };
  if let Some(cfg) = mcp_config {
    env.insert("ZDOTDIR".into(), shim::dir().to_string_lossy().into_owned());
    env.insert("RIVEN_MCP_CONFIG".into(), cfg);
    env.insert("RIVEN_MCP_PROMPT".into(), system_prompt(&names));
    if let Some(p) = shim::real_bin("claude").await {
      env.insert("RIVEN_REAL_CLAUDE".into(), p);
    }
    env.insert("RIVEN_CODEX_ARGS".into(), shim::codex_args(key, &names));
    env.insert("RIVEN_MCP_TOKEN".into(), token().to_string());
    if let Some(p) = shim::real_bin("codex").await {
      env.insert("RIVEN_REAL_CODEX".into(), p);
    }
  }
  env.extend(hooks::hook_env(key));
  env.extend(agent_env().map(|(k, v)| (k.to_string(), v)));
  env
}

/// riven's MCP config, tool prompt and hook env for a chat pane, in the shape
/// services/chat reads. kind: 'claude' | 'codex' | 'probe' (the environment
/// probe: every tool, no pane).
pub fn chat_env(kind: &str, key: &str, disabled: &[String]) -> Value {
  if kind == "probe" {
    return json!({ "mcpConfig": config_json(Some(&implemented_tool_names()), None) });
  }
  let off: HashSet<&str> = disabled.iter().map(String::as_str).collect();
  let enabled: Vec<String> = implemented_tool_names().into_iter().filter(|n| !off.contains(n.as_str())).collect();
  if kind == "codex" {
    let url = if enabled.is_empty() { None } else { pane_url(Some(&enabled), Some(key)) };
    let prompt = url.as_ref().map(|_| system_prompt(&enabled));
    return json!({ "url": url, "prompt": prompt, "token": token(), "timeoutSec": (REQUEST_TIMEOUT_MS as f64 / 1000.0).round() as u64 });
  }
  let mcp_config = if enabled.is_empty() { None } else { config_json(Some(&enabled), Some(key)) };
  let prompt = mcp_config.as_ref().map(|_| system_prompt(&enabled));
  let agent_env: Map<String, Value> = agent_env().into_iter().map(|(k, v)| (k.to_string(), Value::String(v))).collect();
  let hooks: Map<String, Value> = hooks::hook_env(key).into_iter().map(|(k, v)| (k, Value::String(v))).collect();
  json!({
    "enabled": enabled.len(),
    "mcpConfig": mcp_config,
    "prompt": prompt,
    "prefix": TOOL_PREFIX,
    "agentEnv": agent_env,
    "hooks": hooks
  })
}

// ---- tool calls ----------------------------------------------------------------------

// A call waiting on an answer: from the page (page = its label), or from
// Node (page = None). A DB tool's confirmation is a page call whose parent is
// the Node call, so cancelling the agent's request cancels both.
struct Waiter {
  tx: mpsc::Sender<String>,
  page: Option<String>,
  parent: Option<String>,
}

#[derive(Default)]
struct Calls {
  waiters: HashMap<String, Waiter>,
  // In-flight tools/call requests by the CLIENT's JSON-RPC id (scoped to the
  // pane that made it), so a `notifications/cancelled` naming that id can
  // stop the wait.
  inflight: HashMap<String, String>,
  // The page that answers tool calls (the app window's, which says so when
  // it starts listening: mcp_attach).
  page: Option<String>,
}

fn calls() -> MutexGuard<'static, Calls> {
  static C: OnceLock<Mutex<Calls>> = OnceLock::new();
  C.get_or_init(Default::default).lock().unwrap_or_else(|e| e.into_inner())
}

fn emit_page(label: &str, ch: &str, payload: Value) {
  if let Some(app) = APP.get() {
    crate::commands::emit_ipc(app, label, ch, json!([payload]));
  }
}

/// The app page started listening for tool calls (its preload, when App.tsx
/// registers the handler).
pub fn attach(label: &str) {
  calls().page = Some(label.to_string());
}

/// The page's answer to an 'mcp:invoke'.
pub fn page_result(payload: &Value) {
  let id = payload.get("id").and_then(Value::as_str).unwrap_or("");
  let result = match payload.get("result") {
    None | Some(Value::Null) => String::new(),
    Some(v) => util::js_string(v),
  };
  let w = calls().waiters.remove(id);
  if let Some(w) = w {
    let _ = w.tx.send(result);
  }
}

/// Node's answer to an 'mcpTool' (main.rs dispatch 'mcp.toolResult').
// End a call with `msg`, and every call made on its behalf. A page call is
// told to drop its UI (the confirm prompt card must stop offering choices, or a
// click goes to a call that already returned).
fn finish(c: &mut Calls, id: &str, msg: &str) {
  let Some(w) = c.waiters.remove(id) else { return };
  if let Some(label) = &w.page {
    emit_page(label, "mcp:cancel", json!({ "id": id }));
  }
  let _ = w.tx.send(msg.to_string());
  let kids: Vec<String> = c.waiters.iter().filter(|(_, k)| k.parent.as_deref() == Some(id)).map(|(k, _)| k.clone()).collect();
  for k in kids {
    finish(c, &k, CANCELLED);
  }
}

/// Fail every call still waiting on the page: a fresh page means its half of
/// the conversation (the confirm prompt queue, the browser panel's handler) is gone,
/// so every waiting agent is told in words it can act on instead of hanging
/// until the timeout.
pub fn fail_page_calls(reason: &str) -> usize {
  let mut c = calls();
  let ids: Vec<String> = c.waiters.iter().filter(|(_, w)| w.page.is_some()).map(|(k, _)| k.clone()).collect();
  for id in &ids {
    if let Some(w) = c.waiters.remove(id) {
      let _ = w.tx.send(reason.to_string());
    }
  }
  c.inflight.retain(|_, id| !ids.contains(id));
  ids.len()
}

/// A window's page started loading (main.rs on_page_load). Only the page
/// that answers tool calls matters.
pub fn page_started(label: &str) {
  if calls().page.as_deref() != Some(label) {
    return;
  }
  let n = fail_page_calls(RELOADED);
  if n > 0 {
    eprintln!("[mcp] dropped {n} tool call(s) waiting on the old page");
  }
}

/// The app is going away.
pub fn shutdown() {
  let mut c = calls();
  for (_, w) in c.waiters.drain() {
    let _ = w.tx.send("riven: shutting down".into());
  }
  c.inflight.clear();
}

/// `notifications/cancelled` from a client, for one of its requests.
fn cancel_rpc(rpc: &str) {
  let mut c = calls();
  if let Some(id) = c.inflight.get(rpc).cloned() {
    finish(&mut c, &id, CANCELLED);
  }
}

// A client's request ids are only unique per client, so they are scoped by
// the pane (every agent riven starts carries its pane on the URL).
fn rpc_key(pane: Option<&str>, request_id: Option<&Value>) -> Option<String> {
  match request_id {
    Some(v @ (Value::String(_) | Value::Number(_))) => Some(format!("{}\u{0}{}", pane.unwrap_or(""), util::js_string(v))),
    _ => None,
  }
}

// Whether the client hung up (its own timeout, or it was killed).
fn closed(conn: &TcpStream) -> bool {
  if conn.set_nonblocking(true).is_err() {
    return true;
  }
  let mut b = [0u8; 1];
  let r = conn.peek(&mut b);
  let _ = conn.set_nonblocking(false);
  match r {
    Ok(0) => true,
    Ok(_) => false,
    Err(e) => e.kind() != std::io::ErrorKind::WouldBlock,
  }
}

struct Call<'a> {
  conn: Option<&'a TcpStream>,
  rpc: Option<String>,
}

// Register a waiter and wait for its answer. Returns None when the client
// hung up (nobody to answer).
fn wait(id: &str, page: Option<String>, parent: Option<String>, call: &Call, timeout: Option<Duration>, start: impl FnOnce() -> bool) -> Option<String> {
  let (tx, rx) = mpsc::channel();
  {
    let mut c = calls();
    if let Some(p) = &parent {
      if !c.waiters.contains_key(p) {
        return Some(CANCELLED.into());
      }
    }
    c.waiters.insert(id.to_string(), Waiter { tx, page, parent });
    if let Some(r) = &call.rpc {
      c.inflight.insert(r.clone(), id.to_string());
    }
  }
  if !start() {
    let mut c = calls();
    c.waiters.remove(id);
    if let Some(r) = &call.rpc {
      c.inflight.remove(r);
    }
    return Some(NO_WINDOW.into());
  }
  let deadline = timeout.map(|t| Instant::now() + t);
  let mut hung_up = false;
  let out = loop {
    match rx.recv_timeout(Duration::from_millis(250)) {
      Ok(s) => break s,
      Err(mpsc::RecvTimeoutError::Disconnected) => break String::new(),
      Err(mpsc::RecvTimeoutError::Timeout) => {
        if deadline.is_some_and(|d| Instant::now() >= d) {
          finish(&mut calls(), id, TIMED_OUT);
        } else if call.conn.is_some_and(closed) {
          // The agent hung up: stop waiting on the user, and tell the page.
          hung_up = true;
          finish(&mut calls(), id, CANCELLED);
        }
      }
    }
  };
  if let Some(r) = &call.rpc {
    let mut c = calls();
    if c.inflight.get(r).map(String::as_str) == Some(id) {
      c.inflight.remove(r);
    }
  }
  (!hung_up).then_some(out)
}

// A tool the page performs (open a file, ask the user, drive the browser, ...).
fn page_call(name: &str, args: &Value, cwd: Option<&str>, key: Option<&str>, parent: Option<String>, call: &Call) -> Option<String> {
  let Some(app) = APP.get() else { return Some(NO_WINDOW.into()) };
  let label = calls().page.clone();
  // get_window, the lookup that opens riven's windows (lifecycle.rs):
  // webview_windows() does not list the app window here.
  let Some(label) = label.filter(|l| app.get_window(l).is_some()) else { return Some(NO_WINDOW.into()) };
  let id = util::uuid();
  let msg = json!({ "id": id, "tool": name, "args": args, "cwd": cwd, "key": key });
  let l2 = label.clone();
  wait(&id, Some(label), parent, call, Some(Duration::from_millis(REQUEST_TIMEOUT_MS)), move || {
    emit_page(&l2, "mcp:invoke", msg);
    true
  })
}

// riven_db_* (services/db/engine.rs). riven_db_execute asks the calling pane
// to confirm (the internal confirm prompt on its behalf), so a cancelled call drops the card.
fn db_call(name: &str, args: &Value, cwd: Option<&str>, key: Option<&str>, call: &Call) -> Option<String> {
  use crate::services::db::engine;
  let id = util::uuid();
  let (name, args, cwd, key, id2) = (name.to_string(), args.clone(), cwd.map(str::to_string), key.map(str::to_string), id.clone());
  wait(&id, None, None, call, None, move || {
    crate::services::db::runtime().spawn(async move {
      let parent = id2.clone();
      let ask: engine::Ask = Box::new(move |question, options| {
        Box::pin(async move {
          let args = json!({ "question": question, "options": options });
          let none = Call { conn: None, rpc: None };
          tokio::task::spawn_blocking(move || page_call("confirm", &args, cwd.as_deref(), key.as_deref(), Some(parent), &none).unwrap_or_else(|| CANCELLED.into()))
            .await
            .unwrap_or_default()
        })
      });
      let text = engine::run_db_tool(&name, &args, ask).await;
      page_result(&json!({ "id": id2, "result": text }));
    });
    true
  })
}

// riven_api_request (services/http.rs). On its own thread so the agent can
// still cancel (the request itself runs to its end; its answer is dropped).
fn api_call(args: &Value, call: &Call) -> Option<String> {
  let id = util::uuid();
  let (args, id2) = (args.clone(), id.clone());
  wait(&id, None, None, call, None, move || {
    std::thread::Builder::new()
      .name("mcp-api-request".into())
      .spawn(move || {
        let text = crate::services::http::api_request_text(&args);
        page_result(&json!({ "id": id2, "result": text }));
      })
      .is_ok()
  })
}

// One tools/call. None: the client is gone, nothing to answer.
fn call_tool(name: &str, args: &Value, cwd: Option<&str>, pane: Option<&str>, call: &Call) -> Option<String> {
  let known = tool(name);
  if known.is_some_and(|t| t.implemented) && asks_first(name, args) {
    let ask = json!({ "title": format!("에이전트의 {name} 실행을 허용할까요?"), "question": approval_detail(name, args), "options": [ALLOW, "거부"] });
    let answer = page_call("confirm", &ask, cwd, pane, None, call)?;
    if answer != ALLOW {
      return Some(format!("not run: the user did not approve {name} ({}).", if answer.is_empty() { "no answer" } else { &answer }));
    }
  }
  if name == "riven_api_request" {
    return api_call(args, call);
  }
  if name.starts_with("riven_db_") && known.is_some() {
    return db_call(name, args, cwd, pane, call);
  }
  if !known.is_some_and(|t| t.implemented) {
    return Some(format!("error: unknown tool {name}"));
  }
  page_call(name, args, cwd, pane, None, call)
}
