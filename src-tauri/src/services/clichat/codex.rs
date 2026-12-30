// The CLI chat over the interactive `codex` (0.158, measured again on 0.172:
// see "0.172" below). Pure parts: hooks, the
// command line, the rollout translator and the screen heuristics; mod.rs
// runs the session the same way it runs Claude's (a hidden pty, state from
// hooks, the conversation from the session's file).
//
// What a live probe of 0.158 showed (scratch cwd, cheapest model, hooks as
// -c overrides, nothing persisted):
//
// - Codex's hooks take Claude Code's schema: SessionStart carries session_id
//   and transcript_path (the rollout), Stop carries last_assistant_message,
//   PreToolUse/PostToolUse/PermissionRequest carry tool_name "Bash" and
//   tool_input { command, description }. A PermissionRequest hook that
//   prints {"hookSpecificOutput":{"decision":{"behavior":"allow"}}} runs
//   the command without the TUI's own approval menu; printing nothing
//   leaves that menu up ("Would you like to run the following command?").
// - There is no --session-id: a new conversation's id arrives with
//   SessionStart. `codex resume <id>` and `codex fork <id>` continue one.
// - Hooks given with -c are new to Codex's trust list the first time: it
//   shows "Hooks need review" (a menu the chat draws as a card). Trust is
//   keyed by event + position + the command's hash, so the commands never
//   change between runs (everything variable comes from the environment).
// - Esc interrupts a turn; no Stop hook follows.
//
// 0.172 (live probe, 2026-12-08), where it differs:
//
// - A message's parts say who wrote them (content_item_metadata provenance
//   "user" | "harness"). An attached image is three parts: an
//   `<image name=[Image #1] path=...>` text, the image, `</image>`.
// - The model works in code mode: one `exec` call holds a script,
//   `text((await tools.exec_command({cmd:`...`})).output)`, also
//   tools.write_stdin, tools.web__run, tools.mcp__server__tool, several in a
//   Promise.all. Its output begins "Script completed\nWall time 0.1
//   seconds\nOutput:\n". A command that outlives the call answers "Script
//   running with cell ID 42" and is polled with a `wait` function call
//   ({cell_id}) or tools.write_stdin({chars:""}).
// - Enter during a turn hands the message to the running turn (its
//   UserPromptSubmit fires at once, one Stop for both). Enter then Esc is
//   "Model interrupted to submit steer instructions": turn_aborted, and the
//   message runs as a turn of its own.
// - An interrupted reply is not in the rollout at all, only turn_aborted.
// - The screen: "Worked for 6s • 2:09 PM" under a finished reply, list items
//   drawn as "• item", "← for agents · ? for shortcuts" under the input line.
//   A folder never opened shows the input line for a moment and then "Trust
//   this folder?" (a menu).
//
// The rollout (~/.codex/sessions/YYYY/MM/DD/rollout-*-<id>.jsonl) is turned
// into records of the shape transcript::Store reads, so the chat view, the
// turn grouping and the delta logic are shared with Claude.

use serde_json::{json, Value};

/// The hooks a Codex CLI chat runs with. Codex has no Notification or
/// MessageDisplay hook; PermissionRequest is answered through the hook.
pub const EVENTS: &[&str] = &["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PermissionRequest", "Stop"];

fn toml_string(s: &str) -> String {
  serde_json::to_string(s).unwrap_or_default()
}

/// A command hook that POSTs the event to `url` (a shell expression) and
/// prints the answer, which is how a Codex hook answers (stdout).
fn hook_command(url: &str, event: &str, timeout: u64, auth: bool) -> String {
  let headers = if auth { " -H \"Authorization: Bearer $RIVEN_HOOK_TOKEN\" -H \"X-Riven-Pane: $RIVEN_PANE\"" } else { "" };
  format!("curl -s -m {timeout} -X POST -H 'content-type: application/json'{headers} --data-binary @- \"{url}?event={event}&agent=codex\" 2>/dev/null; exit 0")
}

fn overrides_for(url: &str, auth: bool) -> Vec<String> {
  EVENTS
    .iter()
    .map(|ev| {
      let timeout = if *ev == "PermissionRequest" { super::hooks::PERMISSION_TIMEOUT_SECS } else { 5 };
      let cmd = hook_command(url, ev, timeout, auth);
      format!("hooks.{ev}=[{{hooks=[{{type=\"command\",command={},timeout={}}}]}}]", toml_string(&cmd), timeout + 5)
    })
    .collect()
}

/// The CLI chat's hook overrides: to riven's /clichat route, the pane and
/// the token from the environment (RIVEN_CLICHAT_URL, RIVEN_PANE,
/// RIVEN_HOOK_TOKEN), so the commands are the same for every pane and run.
pub fn hook_overrides() -> Vec<String> {
  overrides_for("$RIVEN_CLICHAT_URL", true)
}

/// The probe's hooks: straight to its own server.
#[cfg(test)]
pub fn probe_overrides(base: &str) -> Vec<String> {
  overrides_for(&format!("{base}/clichat"), false)
}

/// The permission modes the chat offers, as Codex's sandbox and approval
/// policy (the headless chat's mapping, services/chat/codex.rs).
pub fn policy(mode: Option<&str>) -> (&'static str, &'static str) {
  match mode {
    Some("plan") => ("read-only", "never"),
    Some("bypassPermissions") => ("danger-full-access", "never"),
    _ => ("workspace-write", "on-request"),
  }
}

/// riven's MCP server for the pane (its url; the token is read from
/// $RIVEN_MCP_TOKEN) and the developer instructions, as -c values.
pub fn mcp_overrides(url: Option<&str>, timeout_sec: u64, instructions: Option<&str>) -> Vec<String> {
  let mut out = Vec::new();
  if let Some(u) = url {
    out.push(format!("mcp_servers.riven.url={}", toml_string(u)));
    out.push("mcp_servers.riven.bearer_token_env_var=\"RIVEN_MCP_TOKEN\"".into());
    out.push(format!("mcp_servers.riven.tool_timeout_sec={timeout_sec}"));
  }
  if let Some(i) = instructions.filter(|i| !i.trim().is_empty()) {
    out.push(format!("developer_instructions={}", toml_string(i)));
  }
  out
}

fn sq(s: &str) -> String {
  format!("'{}'", s.replace('\'', "'\\''"))
}

/// How a launch picks up a conversation.
#[derive(Debug, Clone, PartialEq)]
pub enum Start<'a> {
  New,
  Resume(&'a str),
  Fork(&'a str),
}

/// The command line the hidden shell execs for a Codex CLI chat. `extra`
/// are -c values (hooks, MCP, instructions). The update check is off (an
/// update prompt is not something to answer from a chat).
pub fn command_line(real: Option<&str>, start: &Start, model: Option<&str>, mode: Option<&str>, extra: &[String]) -> String {
  let mut c = vec![real.map(sq).unwrap_or_else(|| "codex".into())];
  match start {
    Start::New => {}
    Start::Resume(id) => c.push(format!("resume {}", sq(id))),
    Start::Fork(id) => c.push(format!("fork {}", sq(id))),
  }
  for o in extra {
    c.push(format!("-c {}", sq(o)));
  }
  c.push("-c check_for_update_on_startup=false".into());
  if let Some(m) = model.filter(|m| !m.is_empty() && *m != "default") {
    c.push(format!("-m {}", sq(m)));
  }
  // Without an explicit pane choice, Codex resolves its own profile and project policy.
  if let Some(m) = mode.filter(|m| !m.is_empty() && *m != "default") {
    let (sandbox, approval) = policy(Some(m));
    c.push(format!("-s {sandbox} -a {approval}"));
  }
  c.join(" ")
}

// ---- the rollout -------------------------------------------------------------------

/// Resolved by Codex after applying its profile and project preferences.
/// Kept separate from launch overrides so reading it never pins a default.
#[derive(Default, Clone, PartialEq, serde::Serialize)]
pub struct RuntimeSettings {
  model: String,
  effort: Option<String>,
  sandbox: Option<String>,
  approval: Option<String>,
}

impl RuntimeSettings {
  fn update(&mut self, settings: &Value) {
    let field = |key: &str| settings.get(key).and_then(Value::as_str).filter(|s| !s.is_empty());
    if let Some(model) = field("model") {
      if model != self.model {
        self.model = model.to_owned();
        self.effort = None;
      }
    }
    if settings.get("effort").is_some() || settings.get("reasoning_effort").is_some() {
      self.effort = field("effort").or_else(|| field("reasoning_effort")).map(str::to_owned);
    }
    if let Some(sandbox) = settings.pointer("/sandbox_policy/type").and_then(Value::as_str) {
      self.sandbox = Some(sandbox.to_owned());
    }
    if let Some(approval) = field("approval_policy") {
      self.approval = Some(approval.to_owned());
    }
  }
}

/// Turns rollout lines into transcript records (the shape Store reads).
/// Records are chained in file order; ids come from the line number, so a
/// re-read of the same file gives the same keys.
#[derive(Default)]
pub struct Translator {
  line: u64,
  last: Option<String>,
  pub settings: RuntimeSettings,
  // Only positions, never the base64 payloads. Rebuilt on resume/truncation.
  pub image_records: std::collections::HashMap<String, (u64, usize)>,
  titled: bool,
  /// Calls that only poll a command still running (`wait`, an empty
  /// write_stdin): not shown, and what they return is that command's output.
  /// The value is the call the output belongs to.
  polls: std::collections::HashMap<String, Option<String>>,
  /// A running script's cell id -> the call that started it.
  cells: std::collections::HashMap<String, String>,
  /// A pty session a poll reads -> the call whose command it is.
  sessions: std::collections::HashMap<String, String>,
  /// The last call that ran a shell command: the owner of a pty session the
  /// first time it is polled (nothing in the rollout names it).
  last_run: Option<String>,
  /// The output shown so far for a call whose command is still running.
  outputs: std::collections::HashMap<String, String>,
}

// Context Codex hands the model as a user message: the environment, the
// AGENTS.md text, IDE context. Not something the person typed.
fn injected(text: &str) -> bool {
  let t = text.trim_start();
  t.starts_with('<') || t.starts_with("# AGENTS.md") || t.starts_with("# Context from my IDE")
}

/// The wrapper Codex puts around an attached image, as the text parts right
/// before and after the image part: `<image name=[Image #1] path="...">` and
/// `</image>`. Only there: the same text typed by the person is theirs.
fn image_wrapper(content: &[Value], i: usize) -> bool {
  let is_image = |j: Option<usize>| j.and_then(|j| content.get(j)).and_then(|c| c.get("type")).and_then(Value::as_str) == Some("input_image");
  let t = content[i].get("text").and_then(Value::as_str).unwrap_or("").trim();
  (t.starts_with("<image name=[Image #") && t.ends_with('>') && is_image(Some(i + 1))) || (t == "</image>" && is_image(i.checked_sub(1)))
}

fn provenance(p: &Value, index: usize) -> Option<&str> {
  p.pointer("/internal_chat_message_metadata_passthrough/content_item_metadata")?.get(index)?.pointer("/provenance/type")?.as_str()
}

/// The same user-only indexing as user_parts. Do not open file paths or
/// network URLs embedded in a message.
pub fn image_at(path: &std::path::Path, (offset, size): (u64, usize), index: usize) -> Option<String> {
  use std::io::{Read, Seek, SeekFrom};
  let mut file = std::fs::File::open(path).ok()?;
  file.seek(SeekFrom::Start(offset)).ok()?;
  let mut bytes = vec![0; size];
  file.read_exact(&mut bytes).ok()?;
  let mut record: Value = serde_json::from_slice(&bytes).ok()?;
  let p = record.get_mut("payload")?;
  if p["type"] != "message" || p["role"] != "user" {
    return None;
  }
  let (at, _) = p["content"].as_array()?.iter().enumerate()
    .filter(|(i, part)| part["type"] == "input_image" && provenance(p, *i).is_none_or(|who| who == "user"))
    .nth(index)?;
  let Value::String(url) = p["content"][at].get_mut("image_url")?.take() else { return None };
  let (mime, data) = url.split_once(";base64,")?;
  (matches!(mime, "data:image/png" | "data:image/jpeg" | "data:image/webp" | "data:image/gif") && !data.is_empty()).then_some(url)
}

/// What the person sent in a user message: its text and how many images.
/// None when none of it is theirs. 0.172 says who wrote each part; without
/// that, a message that begins as injected context is taken for one.
pub(crate) fn user_parts(p: &Value) -> Option<(String, usize)> {
  let content = p.get("content").and_then(Value::as_array)?;
  let mut texts: Vec<&str> = Vec::new();
  let mut images = 0;
  for (i, c) in content.iter().enumerate() {
    // Who wrote this part, when the rollout says (it can say for some parts
    // and not for others: each part is judged on what is known of it).
    let who = provenance(p, i);
    if who.is_some_and(|w| w != "user") {
      continue;
    }
    match c.get("type").and_then(Value::as_str) {
      Some("input_image") => images += 1,
      Some("input_text") => {
        let t = c.get("text").and_then(Value::as_str).unwrap_or("");
        if image_wrapper(content, i) || (who.is_none() && injected(t)) {
          continue;
        }
        texts.push(t);
      }
      _ => {}
    }
  }
  let text = texts.join("\n");
  (!text.trim().is_empty() || images > 0).then_some((text, images))
}

/// A JavaScript string literal starting at `s` (", ' or `): its value, as
/// the script would have it when it runs. None for one whose value cannot be
/// told from the text (a template with `${...}` in it, a broken escape):
/// the caller then shows the script itself rather than a guess.
fn js_string(s: &str) -> Option<String> {
  let mut it = s.chars().peekable();
  let q = it.next().filter(|c| matches!(c, '"' | '\'' | '`'))?;
  let mut out = String::new();
  let hex = |it: &mut std::iter::Peekable<std::str::Chars>, n: usize| -> Option<u32> {
    let h: String = it.by_ref().take(n).collect();
    (h.len() == n).then(|| u32::from_str_radix(&h, 16).ok()).flatten()
  };
  while let Some(c) = it.next() {
    match c {
      '\\' => match it.next()? {
        'n' => out.push('\n'),
        't' => out.push('\t'),
        'r' => out.push('\r'),
        'b' => out.push('\u{8}'),
        'f' => out.push('\u{c}'),
        'v' => out.push('\u{b}'),
        '0' if !it.peek().is_some_and(|c| c.is_ascii_digit()) => out.push('\0'),
        'x' => out.push(char::from_u32(hex(&mut it, 2)?)?),
        'u' => {
          let code = if it.peek() == Some(&'{') {
            it.next();
            let h: String = it.by_ref().take_while(|c| *c != '}').collect();
            u32::from_str_radix(&h, 16).ok()?
          } else {
            let hi = hex(&mut it, 4)?;
            if (0xD800..0xDC00).contains(&hi) {
              // A surrogate pair: the low half follows as its own escape.
              if it.next() != Some('\\') || it.next() != Some('u') {
                return None;
              }
              let lo = hex(&mut it, 4)?;
              if !(0xDC00..0xE000).contains(&lo) {
                return None;
              }
              0x10000 + ((hi - 0xD800) << 10) + (lo - 0xDC00)
            } else {
              hi
            }
          };
          out.push(char::from_u32(code)?);
        }
        '\n' => {}
        other => out.push(other),
      },
      '$' if q == '`' && it.peek() == Some(&'{') => return None,
      c if c == q => return Some(out),
      c => out.push(c),
    }
  }
  None
}

/// What is given for `key:` in a script, every time it appears: the string,
/// or None where it is not a string that can be read (a variable, a
/// template with a value put into it).
fn js_values(script: &str, key: &str) -> Vec<Option<String>> {
  let re = regex::Regex::new(&format!(r"\b{key}\s*:\s*")).unwrap();
  re.find_iter(script).map(|m| js_string(&script[m.end()..])).collect()
}

/// Every `key:` of the script as a string, or None if any is not readable.
fn js_all(script: &str, key: &str) -> Option<Vec<String>> {
  js_values(script, key).into_iter().collect()
}

/// The object literal a script hands a tool, starting at `{`, as JSON:
/// `{path:"/w",n:1}` is {"path":"/w","n":1}. None for anything that is not
/// plain data (a variable, a call, a spread).
fn js_object(s: &str) -> Option<Value> {
  let mut json = String::new();
  let mut depth = 0usize;
  let mut i = 0;
  while i < s.len() {
    let c = s[i..].chars().next()?;
    match c {
      '"' | '\'' | '`' => {
        let v = js_string(&s[i..])?;
        // The literal's own length: to its closing quote, escapes skipped.
        let mut j = i + c.len_utf8();
        let mut esc = false;
        for (k, ch) in s[j..].char_indices() {
          if esc {
            esc = false;
          } else if ch == '\\' {
            esc = true;
          } else if ch == c {
            j += k + ch.len_utf8();
            break;
          }
        }
        json.push_str(&serde_json::to_string(&v).ok()?);
        i = j;
        continue;
      }
      '{' | '[' => depth += 1,
      '}' | ']' => {
        depth = depth.checked_sub(1)?;
        // A trailing comma is fine in JS and not in JSON.
        let kept = json.trim_end().trim_end_matches(',').len();
        json.truncate(kept);
        json.push(c);
        i += 1;
        if depth == 0 {
          return serde_json::from_str(&json).ok();
        }
        continue;
      }
      c if c.is_ascii_alphabetic() || c == '_' || c == '$' => {
        let word: String = s[i..].chars().take_while(|ch| ch.is_ascii_alphanumeric() || *ch == '_' || *ch == '$').collect();
        let after = s[i + word.len()..].trim_start();
        if after.starts_with(':') {
          json.push_str(&format!("\"{word}\""));
        } else if matches!(word.as_str(), "true" | "false" | "null") {
          json.push_str(&word);
        } else {
          return None;
        }
        i += word.len();
        continue;
      }
      _ => {}
    }
    json.push(c);
    i += c.len_utf8();
  }
  None
}

/// A code mode script, as the one thing the chat shows for it.
#[derive(Debug, PartialEq)]
enum Script {
  /// Only asks a running command for more output: the pty session it
  /// reads, when the script names one.
  Poll(Option<String>),
  Tool(String, Value),
}

fn script_call(name: &str, raw: &str) -> Script {
  static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
  let re = RE.get_or_init(|| regex::Regex::new(r"\btools\.([A-Za-z0-9_]+)\s*\(").unwrap());
  let calls: Vec<(&str, usize)> = re.captures_iter(raw).map(|c| (c.get(1).unwrap().as_str(), c.get(0).unwrap().end())).collect();
  let whole = || Script::Tool(name.into(), json!({ "code": raw }));
  let Some(&(first, after)) = calls.first() else {
    // No tool at all: the model looking up which tools it has.
    if raw.contains("ALL_TOOLS") {
      return Script::Tool("ToolSearch".into(), json!({ "query": js_regex(raw).unwrap_or_default() }));
    }
    return whole();
  };
  // The commands it runs, whatever else it does around them.
  let count = |name: &str| calls.iter().filter(|(n, _)| *n == name).count();
  if count("exec_command") > 0 {
    // Every command readable, or the script as it is: a command shown
    // must be the command that ran.
    return match js_all(raw, "cmd").filter(|c| c.len() == count("exec_command")) {
      Some(cmds) => Script::Tool("Bash".into(), json!({ "command": cmds.join("\n") })),
      None => whole(),
    };
  }
  if calls.iter().all(|(n, _)| *n == "write_stdin") {
    // What was typed into the running command. Nothing typed (chars: "",
    // said outright) is a poll; anything not readable is shown as it is.
    let Some(typed) = js_all(raw, "chars").filter(|c| c.len() == calls.len()) else { return whole() };
    if typed.iter().all(String::is_empty) {
      static SESSION: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
      let re = SESSION.get_or_init(|| regex::Regex::new(r"\bsession_id\s*:\s*(\d+)").unwrap());
      return Script::Poll(re.captures(raw).map(|c| c[1].to_string()));
    }
    return Script::Tool("Bash".into(), json!({ "command": typed.concat(), "description": "stdin" }));
  }
  match first {
    "apply_patch" => match js_string(raw[after..].trim_start()) {
      Some(patch) => {
        let (n, i) = tool_call("apply_patch", &Value::String(patch));
        Script::Tool(n, i)
      }
      None => whole(),
    },
    "web__run" => {
      if let Some(q) = js_values(raw, "q").into_iter().flatten().next() {
        Script::Tool("WebSearch".into(), json!({ "query": q }))
      } else if let Some(u) = js_values(raw, "ref_id").into_iter().flatten().next() {
        Script::Tool("WebFetch".into(), json!({ "url": u }))
      } else {
        whole()
      }
    }
    // An MCP tool: its own name and what it was given (the script itself
    // when that is more than plain data).
    other if other.starts_with("mcp__") => {
      let given = raw[after..].trim_start();
      let input = if given.starts_with(')') { Some(json!({})) } else { js_object(given) };
      Script::Tool(other.into(), input.unwrap_or_else(|| json!({ "code": raw })))
    }
    _ => whole(),
  }
}

/// The first regular expression literal of a script (`/riven.*echo/i`).
fn js_regex(raw: &str) -> Option<String> {
  static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
  let re = RE.get_or_init(|| regex::Regex::new(r"[(=,>]\s*/((?:[^/\\\n]|\\.)+)/[a-z]*\.").unwrap());
  re.captures(raw).map(|c| c[1].to_string())
}

/// A script's output without the line code mode puts before it. Returns the
/// cell the script still runs in, if it does.
fn script_output(text: &str) -> (String, Option<String>) {
  static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
  let re = RE.get_or_init(|| regex::Regex::new(r"\AScript (?:running with cell ID (\w+)|[^\n]*)\nWall time [^\n]*\n(?:Output:\n)?").unwrap());
  match re.captures(text) {
    Some(c) => (text[c.get(0).unwrap().end()..].to_string(), c.get(1).map(|m| m.as_str().to_string())),
    None => (text.to_string(), None),
  }
}

fn content_text(content: &Value, kinds: &[&str]) -> String {
  content
    .as_array()
    .into_iter()
    .flatten()
    .filter(|c| c.get("type").and_then(Value::as_str).is_some_and(|t| kinds.contains(&t)))
    .filter_map(|c| c.get("text").and_then(Value::as_str))
    .collect::<Vec<_>>()
    .join("\n")
}

fn output_text(v: &Value) -> String {
  match v {
    Value::String(s) => {
      // function_call_output: a JSON string {"output": "...", "metadata": ...}
      // in older versions, plain text in newer ones.
      serde_json::from_str::<Value>(s).ok().and_then(|j| j.get("output").and_then(Value::as_str).map(str::to_string)).unwrap_or_else(|| s.clone())
    }
    // Output chunks carry their own line ends.
    Value::Array(a) => a.iter().filter_map(|c| c.get("text").and_then(Value::as_str)).collect::<Vec<_>>().concat(),
    Value::Object(o) => o.get("output").map(output_text).or_else(|| o.get("content").map(output_text)).unwrap_or_default(),
    _ => String::new(),
  }
}

/// A tool call as the chat view names it: a shell command is Bash with
/// { command } (code mode's `tools.exec_command({cmd: ...})`, a
/// function_call's command array or string), a patch is Edit with the first
/// file it touches; anything else keeps its name and input.
pub fn tool_call(name: &str, input: &Value) -> (String, Value) {
  let raw = input.as_str().unwrap_or("");
  if name == "exec" || name == "code" {
    // Code mode: a script calling tools.
    return match script_call(name, raw) {
      Script::Tool(n, i) => (n, i),
      Script::Poll(_) => (name.into(), json!({ "code": raw })),
    };
  }
  if name == "apply_patch" {
    let patch = raw.to_string();
    let file = patch.lines().find_map(|l| l.strip_prefix("*** Update File: ").or_else(|| l.strip_prefix("*** Add File: ")).or_else(|| l.strip_prefix("*** Delete File: "))).map(str::trim);
    return ("Edit".into(), json!({ "file_path": file.unwrap_or(""), "patch": patch }));
  }
  let args: Value = match input {
    Value::String(s) => serde_json::from_str(s).unwrap_or_else(|_| json!({ "input": s })),
    v => v.clone(),
  };
  if matches!(name, "shell" | "exec_command" | "local_shell" | "container.exec" | "shell_command") {
    let cmd = match args.get("command").or_else(|| args.get("cmd")) {
      Some(Value::Array(a)) => {
        let parts: Vec<&str> = a.iter().filter_map(Value::as_str).collect();
        // ["bash", "-lc", "the command"] is the command.
        if parts.len() == 3 && parts[1] == "-lc" { parts[2].to_string() } else { parts.join(" ") }
      }
      Some(Value::String(s)) => s.clone(),
      _ => String::new(),
    };
    return ("Bash".into(), json!({ "command": cmd }));
  }
  (name.into(), args)
}

// Asynchronous Codex questions are answered in a separate user record.
// Keep the reply in the current turn and omit internal question IDs.
fn question_reply(text: &str) -> Option<Vec<Value>> {
  let body = text.trim().strip_prefix("<send_user_message_question_reply>")?.strip_suffix("</send_user_message_question_reply>")?;
  let rows = serde_json::from_str::<Vec<Value>>(body).ok()?;
  if rows.is_empty() {
    return None;
  }
  rows.iter().map(|row| {
    row.get("questionItemId")?.as_str()?;
    let question = row.get("question")?.as_str()?;
    let answer = row.get("answer")?.as_str()?;
    Some(json!({ "type": "question_reply", "question": question, "answer": answer }))
  }).collect()
}

impl Translator {
  fn id(&self) -> String {
    format!("codex-{}", self.line)
  }

  fn rec(&mut self, mut v: Value) -> String {
    let id = self.id();
    v["uuid"] = json!(id);
    v["parentUuid"] = self.last.clone().map(Value::String).unwrap_or(Value::Null);
    self.last = Some(id);
    v.to_string()
  }

  /// One rollout line in, zero or more transcript lines out.
  #[cfg(test)]
  pub fn translate(&mut self, line: &str) -> Vec<String> {
    self.translate_at(0, line)
  }

  pub fn translate_at(&mut self, offset: u64, line: &str) -> Vec<String> {
    self.line += 1;
    let Ok(v) = serde_json::from_str::<Value>(line) else { return Vec::new() };
    let p = &v["payload"];
    let ty = v.get("type").and_then(Value::as_str).unwrap_or("");
    let pty = p.get("type").and_then(Value::as_str).unwrap_or("");
    let mut out = Vec::new();
    match (ty, pty) {
      ("turn_context", _) => self.settings.update(p),
      ("event_msg", "thread_settings_applied") => self.settings.update(&p["thread_settings"]),
      ("response_item", "message") => {
        let role = p.get("role").and_then(Value::as_str).unwrap_or("");
        if role == "user" {
          let Some((text, images)) = user_parts(p) else { return out };
          if images == 0 {
            if let Some(rows) = question_reply(&text) {
              out.push(self.rec(json!({ "type": "user", "message": { "role": "user", "content": rows } })));
              return out;
            }
          }
          if images > 0 {
            self.image_records.insert(self.id(), (offset, line.len()));
          }
          let mut blocks = vec![json!({ "type": "text", "text": text })];
          blocks.extend((0..images).map(|_| json!({ "type": "image" })));
          // Codex names a conversation by its first message (no AI title).
          if !self.titled {
            self.titled = true;
            if let Some(first) = text.lines().map(str::trim).find(|l| !l.is_empty()) {
              let t: String = first.chars().take(80).collect();
              out.push(json!({ "type": "ai-title", "aiTitle": t }).to_string());
            }
          }
          out.push(self.rec(json!({ "type": "user", "message": { "role": "user", "content": blocks } })));
        } else if role == "assistant" {
          let text = content_text(&p["content"], &["output_text"]);
          if !text.trim().is_empty() {
            let id = p.get("id").and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| self.id());
            out.push(self.rec(json!({ "type": "assistant", "message": { "id": id, "content": [{ "type": "text", "text": text }] } })));
          }
        }
      }
      ("response_item", "reasoning") => {
        let summary: Vec<&str> = p.get("summary").and_then(Value::as_array).into_iter().flatten().filter_map(|s| s.get("text").and_then(Value::as_str)).collect();
        if !summary.is_empty() {
          out.push(self.rec(json!({ "type": "assistant", "message": { "content": [{ "type": "thinking", "thinking": summary.join("\n\n") }] } })));
        }
      }
      ("response_item", "function_call" | "custom_tool_call" | "local_shell_call") => {
        let name = p.get("name").and_then(Value::as_str).unwrap_or(if pty == "local_shell_call" { "local_shell" } else { "tool" });
        let input = p.get("arguments").or_else(|| p.get("input")).or_else(|| p.get("action")).cloned().unwrap_or(Value::Null);
        let call = p.get("call_id").and_then(Value::as_str).unwrap_or("").to_string();
        // A poll of a command still running is not a step of its own.
        // Only one whose command is known: output put under another call's
        // card would be a wrong record, so a poll that cannot be placed stays
        // a step of its own.
        let owner = if name == "wait" {
          let cell = serde_json::from_str::<Value>(input.as_str().unwrap_or("")).ok().and_then(|a| a.get("cell_id").map(|c| c.as_str().map(str::to_string).unwrap_or_else(|| c.to_string())));
          cell.and_then(|c| self.cells.get(&c).cloned())
        } else if let (true, Script::Poll(Some(session))) = (matches!(name, "exec" | "code"), script_call(name, input.as_str().unwrap_or(""))) {
          match self.sessions.get(&session).cloned() {
            Some(o) => Some(o),
            None => {
              let o = self.last_run.clone();
              if let Some(o) = &o {
                self.sessions.insert(session, o.clone());
              }
              o
            }
          }
        } else {
          None
        };
        if let Some(owner) = owner {
          self.polls.insert(call, Some(owner));
          return out;
        }
        let (name, input) = tool_call(name, &input);
        if name == "Bash" {
          self.last_run = Some(call.clone());
        }
        out.push(self.rec(json!({ "type": "assistant", "message": { "content": [{ "type": "tool_use", "id": call, "name": name, "input": input }] } })));
      }
      ("response_item", "function_call_output" | "custom_tool_call_output") => {
        let call = p.get("call_id").and_then(Value::as_str).unwrap_or("").to_string();
        let (text, cell) = script_output(&output_text(p.get("output").unwrap_or(&Value::Null)));
        let (call, text) = match self.polls.remove(&call) {
          // What a poll returns is more of its command's output.
          Some(owner) => {
            let Some(owner) = owner.filter(|_| !text.trim().is_empty()) else { return out };
            let all = self.outputs.entry(owner.clone()).or_default();
            all.push_str(&text);
            (owner, all.clone())
          }
          None => {
            if let Some(cell) = cell {
              self.cells.insert(cell, call.clone());
              self.outputs.insert(call.clone(), text.clone());
            }
            (call, text)
          }
        };
        out.push(self.rec(json!({ "type": "user", "message": { "role": "user", "content": [{ "type": "tool_result", "tool_use_id": call, "content": text }] } })));
      }
      ("token_usage_record", _) => {
        let u = p.get("usage").cloned().unwrap_or(Value::Null);
        let n = |k: &str| u.get(k).and_then(Value::as_u64).unwrap_or(0);
        let id = p.get("response_id").and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| self.id());
        let cached = n("cached_input_tokens");
        let usage = json!({
          "input_tokens": n("input_tokens").saturating_sub(cached),
          "cache_read_input_tokens": cached,
          "cache_creation_input_tokens": n("cache_write_input_tokens"),
          "output_tokens": n("output_tokens")
        });
        out.push(self.rec(json!({ "type": "assistant", "message": { "id": id, "model": self.settings.model, "content": [], "usage": usage } })));
      }
      ("event_msg", "task_complete") => {
        self.polls.clear();
        self.cells.clear();
        self.sessions.clear();
        self.outputs.clear();
        self.last_run = None;
        let ms = p.get("duration_ms").and_then(Value::as_u64).unwrap_or(0);
        out.push(self.rec(json!({ "type": "system", "subtype": "turn_duration", "durationMs": ms })));
      }
      ("event_msg", "turn_aborted") => {
        out.push(self.rec(json!({ "type": "user", "message": { "role": "user", "content": "[Request interrupted by user]" } })));
      }
      ("event_msg", "error" | "stream_error") => {
        let msg = p.get("message").and_then(Value::as_str).unwrap_or("error");
        out.push(self.rec(json!({ "type": "system", "subtype": "api_error", "content": msg })));
      }
      ("compacted", _) | ("event_msg", "context_compacted") => {
        out.push(self.rec(json!({ "type": "system", "subtype": "compact_boundary", "compactMetadata": { "trigger": "auto" } })));
      }
      _ => {}
    }
    out
  }
}

// ---- the screen --------------------------------------------------------------------
//
// Codex 0.158, idle:
//
//   › Reply with the single word pong.      <- echo of a sent message
//   • pong                                  <- agent message / tool lines
//
//   › Ask Codex to do anything              <- the input line
//     GPT-5.6-Luna low · /path · title      <- status
//     ? for shortcuts
//
// Working: "• Working (3s • esc to interrupt)" above the input line. A menu
// (approval, hook review, folder trust) replaces the input line with
// "› 1. ..." rows and "enter ... · esc ..." under them.

const PROMPT: char = '›';

fn option_row(t: &str) -> bool {
  let t = t.trim_start().trim_start_matches(PROMPT).trim_start();
  let d = t.chars().take_while(|c| c.is_ascii_digit()).count();
  d > 0 && t[d..].starts_with(". ")
}

/// What the bottom of a Codex screen is, as far as typing goes.
///
/// MEASURED 2026-12-08 on 0.172, every slash command and key played against a
/// throwaway session (probe.rs; 220 columns):
/// - The input line is a "› " line at the left edge, then (maybe) the status
///   line, then a hint line. Empty and free it reads "← for agents · ? for
///   shortcuts" (0.158: "? for shortcuts"), a turn running or not. That hint
///   is the one sign that a message typed now goes in as a message.
/// - With text on the line the hint is "tab to queue message", or only the
///   "⚠ 2 warnings · f2 to view" at its right; after Esc "esc again to edit
///   previous message"; ^R "reverse-i-search:"; ^T "Browsing transcript"; `!`
///   "Shell mode". The shortcuts sheet (`?`) puts "? / esc close" there.
/// - A "› " line at the left edge is ALSO the text prompt of /rename ("› Type
///   a name and press Enter") and the selected row of /theme, /mention and
///   `$`; and /memories draws its question beside an input line that looks
///   idle. Each of them has a line of key hints with "esc back", "esc close"
///   or the like, and none has the idle hint under the input line.
/// - Screens with neither an input line nor numbered rows: /config,
///   /experimental, /hooks, /keymap, /plugins, /resume, /statusline, /title,
///   /warnings (also f2), /agents (also Left).
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Bottom {
  /// The input line, empty and taking keys.
  Free,
  /// The input line with something on it, or in a mode of its own (history
  /// search, the shortcuts sheet, shell mode): what is typed now is added to
  /// it, not sent as a message.
  Held,
  /// No input line a message could go into.
  Away,
}

/// What an empty input line shows in grey. 0.172 shows the first; the rest
/// are the ones earlier versions rotated through.
const PLACEHOLDERS: [&str; 9] = [
  "Ask Codex to do anything",
  "Explain this codebase",
  "Summarize recent commits",
  "Implement {feature}",
  "Find and fix a bug in @filename",
  "Write tests for @filename",
  "Improve documentation in @filename",
  "Run /review on my current changes",
  "Use /skills to list available skills",
];
/// How far up from the bottom the input line can start.
const INPUT_LINES: usize = 12;
const IDLE_HINT: &str = "? for shortcuts";
/// What a line of key hints under a dialog or list says about leaving it.
const LEAVE: [&str; 7] = ["esc back", "esc close", "esc cancel", "esc dismiss", "esc exit", "esc skip", "esc clear"];
/// The hint line under an input line that is not free.
const HELD: [&str; 6] = ["tab to queue", "esc again", "reverse-i-search", "Browsing transcript", "Shell mode", "f2 to view"];

/// (/presets writes them "esc · close", in a panel BESIDE an input line that
/// keeps its idle hint: MEASURED 0.172.)
fn key_hints(l: &str) -> bool {
  let l = l.replace(" · ", " ");
  LEAVE.iter().any(|k| l.contains(k))
}

// A field form replaces the composer. Its footer is unambiguous even
// before this process has drawn its first empty input box.
pub fn submit_form(screen: &str) -> bool {
  screen.lines().rev().map(str::trim).find(|l| !l.is_empty()).is_some_and(|line| {
    line.starts_with("enter to submit") && line.ends_with("esc to cancel")
  })
}

// Codex 0.179 draws a full-width rule on each side of the composer in
// some terminal environments. Its lower rule starts in column zero, just
// like a new message. Ignore only a matching pair around the last prompt.
fn composer_rows(screen: &str) -> Vec<&str> {
  let mut lines: Vec<&str> = screen.lines().map(str::trim_end).collect();
  let Some(at) = lines.iter().rposition(|l| l.starts_with(PROMPT)) else { return lines };
  if at == 0 || option_row(lines[at]) { return lines; }
  let rule = lines[at - 1];
  if rule.len() < 20 * '─'.len_utf8() || !rule.chars().all(|c| c == '─') {
    return lines;
  }
  let below = &lines[at + 1..];
  if let Some(offset) = below.iter().take(INPUT_LINES).position(|l| *l == rule) {
    if below[..offset].iter().all(|l| l.is_empty() || l.starts_with(' ')) {
      lines.remove(at + 1 + offset);
      lines.remove(at - 1);
    }
  }
  lines
}

pub fn bottom(screen: &str) -> Bottom {
  if submit_form(screen) {
    return Bottom::Away;
  }
  let mut lines = composer_rows(screen);
  lines.retain(|l| !l.trim().is_empty());
  // At the left edge, where the input line is drawn. An indented "› " is the
  // marker of a list's selected row (the Agent command center: "  › ○ Untitled
  // task"), and taking that for the input line had a message typed into the
  // list, whose Enter opens another conversation.
  // Everything under it is indented (its own further lines, the status line,
  // the hint): a few lines up at most, for a message of several lines.
  let low = lines.len().saturating_sub(INPUT_LINES);
  let Some(at) = (low..lines.len()).rev().take_while(|&i| i + 1 == lines.len() || lines[i + 1].starts_with(' ')).find(|&i| lines[i].starts_with(PROMPT) && !option_row(lines[i]))
  else {
    return Bottom::Away;
  };
  // Numbered rows above the input belong to the reply. A short footer
  // used to put its last list item in the four-row menu check, leaving
  // the input marked Away forever and blocking the composer's queue.
  let under = &lines[at + 1..];
  if under.iter().any(|l| option_row(l)) {
    return Bottom::Away;
  }
  // "? / esc close" (the shortcuts sheet) has the words of the idle hint in it.
  if under.iter().any(|l| l.contains(IDLE_HINT)) && !under.iter().any(|l| key_hints(l)) {
    return Bottom::Free;
  }
  // Key hints right under it: a dialog's own line of text (/rename), or a
  // sheet over the input line (`?`).
  if under.iter().any(|l| key_hints(l)) {
    return Bottom::Away;
  }
  if under.iter().any(|l| HELD.iter().any(|k| l.contains(k))) {
    return Bottom::Held;
  }
  // No hint line under it at all: a dialog beside the input line if its key
  // hints are anywhere on screen (/memories).
  if lines.iter().any(|l| key_hints(l)) {
    return Bottom::Away;
  }
  // MEASURED in the app, 0.172: with text on the line and no warnings to
  // count, the hint line is EMPTY ("tab to queue message" comes and goes).
  // A message typed then was added to the person's draft and sent as one
  // ("my draft리드다. 넷 이라고만 답해라."). Free only when the line shows
  // nothing but the CLI's own greyed prompt.
  let shown = lines[at].trim_start_matches(PROMPT).trim();
  if shown.is_empty() || PLACEHOLDERS.contains(&shown) {
    Bottom::Free
  } else {
    Bottom::Held
  }
}

/// The input line is on screen, empty, and a message typed now is sent.
pub fn has_input_box(screen: &str) -> bool {
  bottom(screen) == Bottom::Free
}

/// What is on the input line while it is held (Bottom::Held), as it shows.
pub fn input_text(screen: &str) -> Option<String> {
  if bottom(screen) != Bottom::Held {
    return None;
  }
  let l = screen.lines().map(str::trim_end).filter(|l| l.starts_with(PROMPT) && !option_row(l)).last()?;
  Some(l.trim_start_matches(PROMPT).trim().to_string()).filter(|t| !t.is_empty())
}

/// A screen with neither an input line nor numbered rows, named for the
/// pane by its line of key hints ("k keep & next · esc dismiss & close"): the
/// one line every such screen has, and it says how to leave. (Its heading
/// cannot be told from the conversation above it.)
pub fn screen_title(screen: &str) -> Option<String> {
  let l = screen.lines().map(str::trim).filter(|l| key_hints(l)).last()?;
  Some(l.chars().take(80).collect::<String>().trim_end().to_string())
}

/// A Codex screen the chat cannot answer as a menu: signing in, the Agent
/// command center.
pub fn blocked(screen: &str) -> Option<&'static str> {
  let low = screen.to_lowercase();
  if low.contains("sign in with chatgpt") || low.contains("provide your own api key") {
    return Some("login");
  }
  // The Agent command center (0.172: Left on an empty input line): every
  // Codex conversation on this machine, and Enter opens the selected one IN
  // THIS TUI. MEASURED 2026-12-08: a pane that got there took a delegated
  // message as keys, opened a conversation from another folder, and went on
  // answering as that one. Nothing is typed while it is up.
  if screen.lines().take(3).any(|l| l.trim_start().starts_with("Agent command center")) {
    return Some("agents");
  }
  // MEASURED 0.172: `codex resume <id>` of a conversation another process has
  // open (the Codex app, a second pane) stops at "This conversation is open
  // in another app … r retry f fork ←/esc command center". Esc there goes to
  // the command center, not back.
  if low.contains("open in another app") && low.contains("retry") {
    return Some("locked");
  }
  None
}

/// The scrollback as it stood when a slash command was typed: how many
/// echoes of it there were (the command on a line of its own), and the last
/// written lines above the input line, which this run's echo comes right
/// under.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct EchoMark {
  count: usize,
  above: Vec<String>,
  /// The "• " block standing right above the input line (last_note).
  note: Option<String>,
}

/// How many lines say where the echo has to stand.
const ABOVE: usize = 3;

fn written_before<'a>(lines: &[&'a str], end: usize) -> Vec<&'a str> {
  let mut out: Vec<&str> = lines[..end].iter().rev().map(|l| l.trim()).filter(|l| !l.is_empty()).take(ABOVE).collect();
  out.reverse();
  out
}

pub fn echo_mark(text: &str, cmd: &str) -> EchoMark {
  let lines = composer_rows(text);
  let count = lines.iter().filter(|l| l.trim() == cmd).count();
  let input = (0..lines.len()).rev().find(|&i| lines[i].starts_with(PROMPT) && !option_row(lines[i]));
  let above = input.map(|i| written_before(&lines, i).into_iter().map(str::to_string).collect()).unwrap_or_default();
  let note = input.and_then(|i| last_note(&lines, i));
  EchoMark { count, above, note }
}

/// The "• " block right above the input line, when that is the last thing
/// written: a command's one-line answer, or the end of the last reply.
fn last_note(lines: &[&str], input: usize) -> Option<String> {
  let mut out: Vec<&str> = Vec::new();
  for l in lines[..input].iter().rev() {
    if let Some(rest) = l.strip_prefix("• ") {
      out.push(rest);
      out.reverse();
      let text = out.join("\n").trim().to_string();
      return (!text.is_empty() && !is_tool_line(rest)).then_some(text);
    }
    let indent = l.len() - l.trim_start().len();
    if !l.trim().is_empty() && indent < 2 {
      return None;
    }
    out.push(l.strip_prefix("  ").unwrap_or(l));
  }
  None
}

/// What a slash command printed: the lines between its echo ("/status" on a
/// line of its own) and the input line. `text` is the scrollback, `before`
/// its echo_mark when the command was typed. None while this run's echo or
/// the input line is not there, when the command opened something instead,
/// or when a turn began.
///
/// This run's echo: there are more echoes than there were. The scrollback
/// holds a fixed number of lines, so once it is full a new echo can come in
/// as the oldest goes out and the count stands still; then, and only then,
/// the last echo is this run's if it stands right under the lines that were
/// last above the input line. (The lines after the echo are no sign of a
/// run: a resize lays the old output out again.)
pub fn command_output(text: &str, cmd: &str, before: &EchoMark) -> Option<String> {
  if !has_input_box(text) {
    return None;
  }
  let lines = composer_rows(text);
  let fresh = {
    let count = lines.iter().filter(|l| l.trim() == cmd).count();
    let full = lines.len() >= crate::services::pty::MODEL_SCROLLBACK;
    let under = lines.iter().rposition(|l| l.trim() == cmd).is_some_and(|last| !before.above.is_empty() && written_before(&lines, last) == before.above);
    count > before.count || (full && count > 0 && count == before.count && under)
  };
  if !fresh {
    // No echo of it. MEASURED on 0.172 (probe, 2026-12-08): /pwd and /fast
    // write no echo, only one "• " line above the input line ("• Current
    // working directory: /w", "• Service tier set to priority"). A block
    // there that was not there when the command was typed is its answer.
    // (/compact has its own display: the pane shows the compaction itself.)
    let input = (0..lines.len()).rev().find(|&i| lines[i].starts_with(PROMPT) && !option_row(lines[i]))?;
    let note = last_note(&lines, input)?;
    // Without its spacing: the reply that stood there, laid out again after
    // a resize, is still that reply.
    let ink = |t: &str| t.chars().filter(|c| !c.is_whitespace()).collect::<String>();
    let was = before.note.as_deref().map(ink);
    return (cmd != "/compact" && was.as_deref() != Some(ink(&note).as_str())).then_some(note);
  }
  let input = (0..lines.len()).rev().find(|&i| lines[i].starts_with(PROMPT) && !option_row(lines[i]))?;
  let echo = lines[..input].iter().rposition(|l| l.trim() == cmd)?;
  let body = &lines[echo + 1..input];
  if body.iter().any(|l| l.starts_with(PROMPT) || l.starts_with('•')) {
    return None;
  }
  let text = body.iter().map(|l| l.strip_prefix("  ").unwrap_or(l)).collect::<Vec<_>>().join("\n").trim().to_string();
  (!text.is_empty()).then_some(text)
}

// Codex can leave a separate working indicator below a growing reply.
// Strip only the status footer, before locating the last message bullet.
fn reply_rows(screen: &str) -> Option<Vec<&str>> {
  let mut lines = composer_rows(screen);
  let input = lines.iter().rposition(|line| line.starts_with(PROMPT) && !option_row(line))?;
  // Without the composer, the last › is often a *user message*. Never
  // reinterpret the answer above that message as a new streaming reply.
  if submit_form(screen) || lines[input + 1..].iter().any(|l| !l.is_empty() && (!l.starts_with(' ') || option_row(l))) {
    return None;
  }
  lines.truncate(input);
  while lines.last().is_some_and(|line| {
    let row = line.trim();
    row.is_empty() || row == "• Working" || row.starts_with("• Working (") || row.ends_with("esc to interrupt)")
  }) {
    lines.pop();
  }
  if let Some(prompt) = lines.iter().rposition(|line| line.starts_with(PROMPT)) {
    lines.drain(..=prompt);
  }
  Some(lines)
}

fn tool_summary(line: &str) -> bool {
  line.split(['▸', '▾', '‣', '▶', '▼', '▹', '▷']).skip(1).any(|after| {
    if is_tool_line(after.trim_start()) {
      return true;
    }
    let mut words = after.split_whitespace();
    words.next().is_some_and(|n| n.parse::<u32>().is_ok())
      && words.next() == Some("tool")
      && matches!(words.next(), Some("call" | "calls"))
  })
}

/// The lower part of a reply whose first line has run off the top of the
/// screen: the indented lines under the prompt Codex keeps on the top row,
/// down to where the reply ends. None when the reply's "• " line is still
/// shown (extract reads those).
///
/// MEASURED on Codex 0.172 (the app's log, 2026-12-08), a 30-paragraph
/// answer on 50 rows: the top row stays "› <the prompt>", the reply scrolls
/// under it, and while it is written it is not in the scrollback (50 lines
/// held), so once its first line is gone there is no place left to read the
/// whole of it from.
pub fn extract_tail(screen: &str) -> Option<Vec<String>> {
  let turn = reply_rows(screen)?;
  let mut out: Vec<String> = Vec::new();
  for l in &turn {
    if tool_summary(l) {
      return None;
    }
    let indent = l.len() - l.trim_start().len();
    if !l.trim().is_empty() && (indent < 2 || l.trim_start().starts_with('└')) {
      // A "• " line under the prompt: the reply starts on the screen, or
      // this is a tool's block. Not a tail either way.
      return None;
    }
    out.push(l.strip_prefix("  ").unwrap_or(l).to_string());
  }
  while out.last().is_some_and(|l| l.trim().is_empty() || is_clock(l.trim()) || l.trim().starts_with("Worked for ")) {
    out.pop();
  }
  list_marks(&mut out);
  let first = out.iter().position(|l| !l.trim().is_empty())?;
  Some(out.split_off(first))
}

/// How many of the last lines read are not held to: the TUI is still laying
/// them out (same log: a paragraph drawn before the blank line above it,
/// the one before it a tick later).
const UNSETTLED: usize = 3;

/// `prev` (the reply as read so far) carried on with `tail` (extract_tail):
/// the tail's first line is found in `prev`, the written lines after it
/// have to be the same ones, and what the tail has beyond `prev` is added.
/// Blank lines are not compared (they are drawn in late). None when the two
/// do not overlap by two settled lines, or do not agree where they overlap.
pub fn continue_reply(prev: &str, tail: &[String]) -> Option<String> {
  let lines: Vec<&str> = prev.lines().map(str::trim_end).collect();
  let had: Vec<(usize, &str)> = lines.iter().copied().enumerate().filter(|(_, l)| !l.trim().is_empty()).collect();
  let new: Vec<&str> = tail.iter().map(|l| l.trim_end()).filter(|l| !l.trim().is_empty()).collect();
  let settled = had.len().checked_sub(UNSETTLED)?;
  let first = *new.first()?;
  let at = (0..settled).rev().find(|&i| had[i].1 == first && settled - i >= 2 && (i..settled).all(|j| new.get(j - i) == Some(&had[j].1)))?;
  Some(lines[..had[at].0].iter().copied().chain(tail.iter().map(String::as_str)).collect::<Vec<_>>().join("\n"))
}

fn is_tool_line(rest: &str) -> bool {
  ["Ran ", "Running ", "Working", "Explored", "Exploring", "Edited ", "Editing ", "Read ", "Searched ", "Added ", "Deleted ", "Updated ", "Waited", "Called ", "Calling "]
    .iter()
    .any(|p| rest.starts_with(p))
}

/// The reply being streamed: the last "• " block of this turn that is not a
/// tool line, above the input line. None when unsure.
pub fn extract(screen: &str) -> Option<String> {
  let turn = reply_rows(screen)?;
  let b = turn.iter().rposition(|l| l.starts_with('•'))?;
  // A compact tool row belongs to the preceding commentary. Its wrapped
  // command is indented exactly like a continuation of the assistant text.
  if turn[b..].iter().any(|line| tool_summary(line)) {
    return None;
  }
  let rest = turn[b].trim_start_matches('•').trim_start();
  if is_tool_line(rest) {
    return None;
  }
  let mut out = vec![rest.to_string()];
  for l in &turn[b + 1..] {
    let indent = l.len() - l.trim_start().len();
    if !l.trim().is_empty() && (indent < 2 || l.trim_start().starts_with('└')) {
      break;
    }
    out.push(l.strip_prefix("  ").unwrap_or(l).to_string());
  }
  // The time stamp Codex prints under a finished reply ("3:20 PM", or
  // "Worked for 6s • 2:09 PM" since 0.172).
  while out.last().is_some_and(|l| l.trim().is_empty() || is_clock(l.trim()) || l.trim().starts_with("Worked for ")) {
    out.pop();
  }
  // A list item is drawn "• item": as markdown again, so the preview reads
  // as a list (and not as one run-on paragraph) before the transcript lands.
  list_marks(&mut out);
  let text = out.join("\n").trim().to_string();
  (!text.is_empty()).then_some(text)
}

/// "• item" back to "- item" (extract and extract_tail both: the lines of
/// one are matched against the other's).
fn list_marks(out: &mut [String]) {
  for l in out {
    let indent = l.len() - l.trim_start().len();
    if let Some(rest) = l.trim_start().strip_prefix("• ").or_else(|| l.trim_start().strip_prefix("◦ ")) {
      *l = format!("{}- {rest}", " ".repeat(indent));
    }
  }
}

fn is_clock(s: &str) -> bool {
  let s = s.trim_end_matches(" AM").trim_end_matches(" PM");
  let mut it = s.split(':');
  matches!((it.next(), it.next(), it.next()), (Some(h), Some(m), None) if !h.is_empty() && h.len() <= 2 && m.len() == 2 && h.chars().chain(m.chars()).all(|c| c.is_ascii_digit()))
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::services::clichat::transcript::{Item, Store};

  #[test]
  fn runtime_settings_are_available_before_usage_and_follow_model_changes() {
    let mut tr = Translator::default();
    tr.translate(r#"{"type":"turn_context","payload":{"model":"gpt-6.3-astra","effort":"medium","sandbox_policy":{"type":"workspace-write"},"approval_policy":"on-request"}}"#);
    assert_eq!(tr.settings.model, "gpt-6.3-astra");
    assert_eq!(tr.settings.effort.as_deref(), Some("medium"));
    assert_eq!(tr.settings.sandbox.as_deref(), Some("workspace-write"));
    assert_eq!(tr.settings.approval.as_deref(), Some("on-request"));
    tr.translate(r#"{"type":"event_msg","payload":{"type":"thread_settings_applied","thread_settings":{"model":"other","reasoning_effort":"high"}}}"#);
    assert_eq!(tr.settings.model, "other");
    assert_eq!(tr.settings.effort.as_deref(), Some("high"));
    tr.translate(r#"{"type":"turn_context","payload":{"model":"third"}}"#);
    assert!(tr.settings.effort.is_none());
  }

  // Hand-written in the shape 0.158 writes (fields trimmed to the ones read;
  // the text is made up).
  fn fixture() -> Vec<&'static str> {
    vec![
      r#"{"timestamp":"t","type":"session_meta","payload":{"id":"01a20714-ff45-71b2-8530-000000000001","cwd":"/w","originator":"codex-tui"}}"#,
      r#"{"timestamp":"t","type":"event_msg","payload":{"type":"task_started","turn_id":"t1"}}"#,
      r#"{"timestamp":"t","type":"response_item","payload":{"type":"message","id":"m0","role":"developer","content":[{"type":"input_text","text":"<permissions instructions>"}]}}"#,
      r#"{"timestamp":"t","type":"response_item","payload":{"type":"message","id":"m1","role":"user","content":[{"type":"input_text","text":"<environment_context>x</environment_context>"}]}}"#,
      r#"{"timestamp":"t","type":"response_item","payload":{"type":"message","id":"m2","role":"user","content":[{"type":"input_text","text":"Make a file\nplease"}]}}"#,
      r#"{"timestamp":"t","type":"turn_context","payload":{"turn_id":"t1","model":"gpt-5.6-luna","approval_policy":"on-request"}}"#,
      r#"{"timestamp":"t","type":"response_item","payload":{"type":"reasoning","id":"r1","summary":[],"encrypted_content":"x"}}"#,
      r#"{"timestamp":"t","type":"response_item","payload":{"type":"custom_tool_call","id":"c1","status":"completed","call_id":"call_1","name":"exec","input":"const r = await tools.exec_command({cmd:\"touch \\\"a b.txt\\\"\",workdir:\"/w\",yield_time_ms:10000}); text(r.output);"}}"#,
      r#"{"timestamp":"t","type":"token_usage_record","payload":{"response_id":"resp_1","usage":{"input_tokens":1000,"cached_input_tokens":800,"cache_write_input_tokens":0,"output_tokens":20,"total_tokens":1020}}}"#,
      r#"{"timestamp":"t","type":"response_item","payload":{"type":"custom_tool_call_output","id":"o1","call_id":"call_1","output":[{"type":"input_text","text":"Script completed\n"},{"type":"input_text","text":"done\n"}]}}"#,
      r#"{"timestamp":"t","type":"response_item","payload":{"type":"message","id":"m3","role":"assistant","content":[{"type":"output_text","text":"Created it."}],"phase":"final_answer"}}"#,
      r#"{"timestamp":"t","type":"event_msg","payload":{"type":"task_complete","turn_id":"t1","last_agent_message":"Created it.","duration_ms":4200}}"#,
      r#"{"timestamp":"t","type":"response_item","payload":{"type":"function_call","name":"shell","arguments":"{\"command\":[\"bash\",\"-lc\",\"ls -la\"]}","call_id":"call_2"}}"#,
      r#"{"timestamp":"t","type":"response_item","payload":{"type":"function_call_output","call_id":"call_2","output":"{\"output\":\"a b.txt\\n\",\"metadata\":{\"exit_code\":0}}"}}"#,
      r#"{"timestamp":"t","type":"event_msg","payload":{"type":"turn_aborted","reason":"interrupted"}}"#,
      "not json",
    ]
  }

  fn store() -> Store {
    let mut tr = Translator::default();
    let mut st = Store::default();
    for l in fixture() {
      for r in tr.translate(l) {
        st.ingest(&r);
      }
    }
    st
  }

  #[test]
  fn rollout_items() {
    let st = store();
    assert_eq!(st.title(), Some("Make a file"));
    let items = st.branch();
    let kinds: Vec<String> = items
      .iter()
      .map(|i| match i {
        Item::User { text, .. } => format!("user:{text}"),
        Item::Text { text, .. } => format!("text:{text}"),
        Item::Tool { name, input, .. } => format!("tool:{name}:{}", input["command"].as_str().unwrap_or("")),
        Item::ToolResult { text, tool_id, .. } => format!("result:{tool_id}:{}", text.trim()),
        Item::Usage { model, input, cache_read, output, .. } => format!("usage:{model}:{input}:{cache_read}:{output}"),
        Item::TurnEnd { duration_ms, .. } => format!("end:{duration_ms}"),
        Item::Note { level, .. } => format!("note:{level}"),
        other => format!("{other:?}"),
      })
      .collect();
    assert_eq!(
      kinds,
      vec![
        "user:Make a file\nplease",
        "tool:Bash:touch \"a b.txt\"",
        "usage:gpt-5.6-luna:200:800:20",
        "result:call_1:Script completed\ndone",
        "text:Created it.",
        "end:4200",
        "tool:Bash:ls -la",
        "result:call_2:a b.txt",
        "note:interrupted",
      ]
    );
    // The same file read again gives the same keys (a tail restart).
    let again: Vec<String> = store().branch().iter().map(|i| i.key().to_string()).collect();
    assert_eq!(again, items.iter().map(|i| i.key().to_string()).collect::<Vec<_>>());
    assert_eq!(crate::services::clichat::transcript::last_reply(&items[..5]).as_deref(), Some("Created it."));
  }

  // Shapes copied from a 0.172 rollout (2026-12-08), text shortened.
  #[test]
  fn terminal_question_replies_are_not_new_prompts() {
    let text = r#"<send_user_message_question_reply>
[{"questionItemId":"internal","question":"Which?","answer":"Build"},{"questionItemId":"other","question":"When?","answer":"지금"}]
</send_user_message_question_reply>"#;
    let line = json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":text}],
      "internal_chat_message_metadata_passthrough":{"content_item_metadata":[{"provenance":{"type":"user"}}]}}}).to_string();
    let mut st = Store::default();
    for r in Translator::default().translate(&line) {
      st.ingest(&r);
    }
    assert!(matches!(&st.branch()[..], [Item::Answer { question, answer, .. }, Item::Answer { answer: second, .. }]
      if question == "Which?" && answer == "Build" && second == "지금"));
    assert!(question_reply("<send_user_message_question_reply>oops</send_user_message_question_reply>").is_none());
  }

  #[test]
  fn an_attached_image_keeps_its_message() {
    let line = r#"{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"<image name=[Image #1] path=\"/tmp/a.png\">"},{"type":"input_image","image_url":"data:x"},{"type":"input_text","text":"</image>"},{"type":"input_text","text":"look at this [Image #1]"}],"internal_chat_message_metadata_passthrough":{"content_item_metadata":[{"provenance":{"type":"user"}},{"provenance":{"type":"user"}},{"provenance":{"type":"user"}},{"provenance":{"type":"user"}}]}}}"#;
    let mut st = Store::default();
    for r in Translator::default().translate(line) {
      st.ingest(&r);
    }
    assert!(matches!(&st.branch()[..], [Item::User { text, images: 1, .. }] if text == "look at this [Image #1]"));
  }

  #[test]
  fn who_wrote_a_part_decides_not_how_it_begins() {
    let msg = |text: &str, who: &str| {
      json!({ "type": "response_item", "payload": { "type": "message", "role": "user", "content": [{ "type": "input_text", "text": text }], "internal_chat_message_metadata_passthrough": { "content_item_metadata": [{ "provenance": { "type": who } }] } } }).to_string()
    };
    let shown = |line: String| !Translator::default().translate(&line).is_empty();
    assert!(shown(msg("<button>fix this</button>", "user")));
    assert!(!shown(msg("<turn_aborted>\nThe user interrupted</turn_aborted>", "harness")));
    assert!(!shown(msg("plain but from the harness", "harness")));
    // The image wrapper is one only around an image: typed, it is a message.
    assert!(shown(msg("<image name=[Image #1] path=\"a.png\">", "user")));
    assert!(shown(msg("<image href=\"a.png\"></image>", "user")));
    // No word on who wrote a part: the old rule for that part.
    let bare = |text: &str| json!({ "type": "response_item", "payload": { "type": "message", "role": "user", "content": [{ "type": "input_text", "text": text }], "internal_chat_message_metadata_passthrough": { "content_item_metadata": [] } } }).to_string();
    assert!(!shown(bare("<environment_context>x</environment_context>")));
    assert!(shown(bare("fix the build")));
  }

  #[test]
  fn scripts() {
    let bash = |raw: &str| match script_call("exec", raw) {
      Script::Tool(n, i) if n == "Bash" => i["command"].as_str().unwrap_or("").to_string(),
      other => format!("{other:?}"),
    };
    // A template literal, with a heredoc in it.
    assert_eq!(bash("text(await tools.exec_command({cmd:`python3 - <<'PY'\nprint(\\`x\\`)\nPY`}))"), "python3 - <<'PY'\nprint(`x`)\nPY");
    assert_eq!(bash(r#"text((await tools.exec_command({cmd:"ls -a \"a b\""})).output)"#), "ls -a \"a b\"");
    // Several at once: every command, whatever runs beside them.
    assert_eq!(bash(r#"await Promise.all([tools.exec_command({cmd:"head a"}).then(r=>text(r.output)),tools.web__run({open:[{ref_id:"https://x.dev"}]}),tools.exec_command({cmd:"ls"})])"#), "head a\nls");
    assert_eq!(script_call("exec", r#"text(await tools.write_stdin({session_id:53837,chars:"",yield_time_ms:1000}))"#), Script::Poll(Some("53837".into())));
    // What cannot be read is shown as written, never as a guess: input from
    // a variable is not "nothing typed", a template with a value in it is
    // not the command that ran.
    assert!(matches!(script_call("exec", "tools.write_stdin({session_id:id,chars:answer})"), Script::Tool(n, i) if n == "exec" && i.get("code").is_some()));
    assert!(matches!(script_call("exec", "tools.exec_command({cmd:`rm ${dir}/x`})"), Script::Tool(n, _) if n == "exec"));
    assert_eq!(js_string(r#""\x41\u{1F600}\uD83D\uDE00\0""#).as_deref(), Some("A😀😀\0"));
    assert_eq!(js_string("`a${b}`"), None);
    assert_eq!(bash(r#"text(await tools.write_stdin({session_id:1,chars:"y\n"}))"#), "y\n");
    assert_eq!(script_call("exec", r#"text(await tools.web__run({search_query:[{q:"codex skills"}]}))"#), Script::Tool("WebSearch".into(), json!({ "query": "codex skills" })));
    assert_eq!(script_call("exec", r#"tools.web__run({open:[{ref_id:"https://x.dev/a"}]})"#), Script::Tool("WebFetch".into(), json!({ "url": "https://x.dev/a" })));
    assert!(matches!(script_call("exec", r#"text((await tools.mcp__riven__riven_open_workspace({path:"/w"})))"#), Script::Tool(n, _) if n == "mcp__riven__riven_open_workspace"));
    assert!(matches!(script_call("exec", "tools.apply_patch(\"*** Begin Patch\\n*** Update File: a.rs\\n@@\\n-x\\n+y\\n*** End Patch\")"), Script::Tool(n, i) if n == "Edit" && i["file_path"] == "a.rs"));
    assert!(matches!(script_call("exec", "text(1 + 1)"), Script::Tool(n, _) if n == "exec"));
    // As 0.172 wrote it in the live probe: an MCP tool with what it was given.
    assert_eq!(
      script_call("exec", "const r = await tools.mcp__riven__riven_echo({text:\"riven-mcp-ok\"});\ntext(r);"),
      Script::Tool("mcp__riven__riven_echo".into(), json!({ "text": "riven-mcp-ok" }))
    );
    assert_eq!(script_call("exec", "text(await tools.mcp__riven__riven_agents())"), Script::Tool("mcp__riven__riven_agents".into(), json!({})));
    assert_eq!(js_object("{a:'x',b:[1,2,],c:{d:true,},}) rest"), Some(json!({ "a": "x", "b": [1, 2], "c": { "d": true } })));
    assert_eq!(js_object("{a:`multi\nline`, \"quoted key\": null}"), Some(json!({ "a": "multi\nline", "quoted key": null })));
    // A template with a value put into it is not a value that can be shown.
    assert!(matches!(script_call("exec", "tools.mcp__x__y({path:`/repo/${name}`})"), Script::Tool(_, i) if i.get("code").is_some()));
    // Not plain data: the script stays what is shown.
    assert!(matches!(script_call("exec", "tools.mcp__x__y({path:dir})"), Script::Tool(_, i) if i.get("code").is_some()));
    // The model looking for a tool.
    assert_eq!(
      script_call("exec", "const hits = ALL_TOOLS.filter(x => /riven.*echo|echo.*riven/i.test(x.name)); text(JSON.stringify(hits))"),
      Script::Tool("ToolSearch".into(), json!({ "query": "riven.*echo|echo.*riven" }))
    );
  }

  // npm run dev, as 0.172 recorded it: the script outlives its call and is
  // polled; the polls are not steps, and what they return is its output.
  #[test]
  fn a_running_command_and_its_polls_are_one_step() {
    let lines = [
      r#"{"type":"response_item","payload":{"type":"custom_tool_call","call_id":"c1","name":"exec","input":"text(await tools.exec_command({cmd:\"npm run dev\"}))"}}"#,
      r#"{"type":"response_item","payload":{"type":"custom_tool_call_output","call_id":"c1","output":[{"type":"input_text","text":"Script running with cell ID 42\nWall time 1.0 seconds\nOutput:\n"},{"type":"input_text","text":"starting\n"}]}}"#,
      r#"{"type":"response_item","payload":{"type":"function_call","name":"wait","arguments":"{\"cell_id\":\"42\",\"yield_time_ms\":1000}","call_id":"w1"}}"#,
      r#"{"type":"response_item","payload":{"type":"function_call_output","call_id":"w1","output":"Script running with cell ID 42\nWall time 1.0 seconds\nOutput:\n"}}"#,
      r#"{"type":"response_item","payload":{"type":"function_call","name":"wait","arguments":"{\"cell_id\":\"42\"}","call_id":"w2"}}"#,
      r#"{"type":"response_item","payload":{"type":"function_call_output","call_id":"w2","output":"Script completed\nWall time 9.0 seconds\nOutput:\nready on :3000\n"}}"#,
      r#"{"type":"response_item","payload":{"type":"custom_tool_call","call_id":"c2","name":"exec","input":"text(await tools.write_stdin({session_id:7,chars:\"\"}))"}}"#,
      r#"{"type":"response_item","payload":{"type":"custom_tool_call_output","call_id":"c2","output":[{"type":"input_text","text":"Script completed\nWall time 0.1 seconds\nOutput:\n"}]}}"#,
      // Another tool runs, then session 7 is polled again: still c1's
      // output, not the patch's.
      r#"{"type":"response_item","payload":{"type":"custom_tool_call","call_id":"p1","name":"apply_patch","input":"*** Begin Patch\n*** Add File: a.txt\n+x\n*** End Patch"}}"#,
      r#"{"type":"response_item","payload":{"type":"custom_tool_call","call_id":"c3","name":"exec","input":"text(await tools.write_stdin({session_id:7,chars:\"\"}))"}}"#,
      r#"{"type":"response_item","payload":{"type":"custom_tool_call_output","call_id":"c3","output":[{"type":"input_text","text":"Script completed\nWall time 0.1 seconds\nOutput:\nlate line\n"}]}}"#,
      // A cell nobody started here: a step of its own.
      r#"{"type":"response_item","payload":{"type":"function_call","name":"wait","arguments":"{\"cell_id\":\"99\"}","call_id":"w9"}}"#,
    ];
    let mut tr = Translator::default();
    let mut st = Store::default();
    for l in lines {
      for r in tr.translate(l) {
        st.ingest(&r);
      }
    }
    let seen: Vec<String> = st
      .branch()
      .iter()
      .map(|i| match i {
        Item::Tool { name, input, .. } => format!("tool:{name}:{}", input["command"].as_str().unwrap_or("")),
        Item::ToolResult { tool_id, text, .. } => format!("result:{tool_id}:{text}"),
        other => format!("{other:?}"),
      })
      .collect();
    assert_eq!(
      seen,
      vec![
        "tool:Bash:npm run dev",
        "result:c1:starting\n",
        "result:c1:starting\nready on :3000\n",
        "tool:Edit:",
        "result:c1:starting\nready on :3000\nlate line\n",
        "tool:wait:",
      ]
    );
  }

  #[test]
  fn tool_calls() {
    let (n, i) = tool_call("apply_patch", &json!("*** Begin Patch\n*** Update File: src/a.rs\n@@\n-x\n+y\n*** End Patch"));
    assert_eq!((n.as_str(), i["file_path"].as_str()), ("Edit", Some("src/a.rs")));
    let (n, i) = tool_call("exec", &json!("text(await tools.view_image({path:\"x.png\"}))"));
    assert_eq!(n, "exec");
    assert!(i["code"].as_str().unwrap().contains("view_image"));
    let (n, i) = tool_call("exec_command", &json!("{\"cmd\":\"git status\"}"));
    assert_eq!((n.as_str(), i["command"].as_str()), ("Bash", Some("git status")));
    let (n, i) = tool_call("riven__riven_agents", &json!("{\"x\":1}"));
    assert_eq!((n.as_str(), i["x"].as_u64()), ("riven__riven_agents", Some(1)));
  }

  #[test]
  fn command_lines() {
    let x = vec!["hooks.Stop=[]".to_string()];
    assert_eq!(
      command_line(Some("/b/codex"), &Start::New, Some("gpt-5.6-luna"), Some("acceptEdits"), &x),
      "'/b/codex' -c 'hooks.Stop=[]' -c check_for_update_on_startup=false -m 'gpt-5.6-luna' -s workspace-write -a on-request"
    );
    assert_eq!(command_line(None, &Start::Resume("id-1"), Some("default"), Some("plan"), &[]), "codex resume 'id-1' -c check_for_update_on_startup=false -s read-only -a never");
    assert_eq!(command_line(None, &Start::New, None, None, &[]), "codex -c check_for_update_on_startup=false");
    assert_eq!(command_line(None, &Start::Resume("id-1"), Some("default"), Some("default"), &[]), "codex resume 'id-1' -c check_for_update_on_startup=false");
    assert_eq!(command_line(None, &Start::Fork("id-1"), None, None, &[]), "codex fork 'id-1' -c check_for_update_on_startup=false");
  }

  #[test]
  fn hooks_and_mcp() {
    let h = hook_overrides();
    assert_eq!(h.len(), EVENTS.len());
    let stop = h.iter().find(|o| o.starts_with("hooks.Stop=")).unwrap();
    assert!(stop.contains("$RIVEN_CLICHAT_URL?event=Stop&agent=codex"));
    assert!(stop.contains("X-Riven-Pane: $RIVEN_PANE"));
    // A TOML inline array of matcher groups with one command hook.
    assert!(stop.starts_with("hooks.Stop=[{hooks=[{type=\"command\",command=\"curl -s -m 5 "));
    assert!(stop.ends_with("exit 0\",timeout=10}]}]"));
    let perm = h.iter().find(|o| o.starts_with("hooks.PermissionRequest=")).unwrap();
    assert!(perm.contains("-m 600"));
    let m = mcp_overrides(Some("http://127.0.0.1:1/mcp/x"), 300, Some("be \"brief\""));
    assert_eq!(m[0], "mcp_servers.riven.url=\"http://127.0.0.1:1/mcp/x\"");
    assert_eq!(m[3], "developer_instructions=\"be \\\"brief\\\"\"");
    assert!(mcp_overrides(None, 1, Some(" ")).is_empty());
  }

  // Screens from the live probe (0.158), trimmed.
  const IDLE: &str = "  >_ OpenAI Codex (v0.158.0)\n\n› Reply with the single word pong.\n\n• pong\n  3:20 PM\n\n› Ask Codex to do anything\n\n  GPT-5.6-Luna low · /w · Reply with pong\n  ? for shortcuts";
  const ASKING: &str = "› Same again for: touch c.txt\n\n• Running touch c.txt\n\n  Would you like to run the following command?\n\n  $ touch c.txt\n\n› 1. Yes, proceed (y)\n  2. Yes, and don't ask again for commands that start with `touch c.txt` (p)\n  3. No, and tell Codex what to do differently (esc)\n\n  Press enter to confirm or esc to cancel";
  const HOOKS: &str = "  Hooks need review\n  6 hooks are new or changed.\n  Hooks can run outside the sandbox after you trust them.\n\n› 1. Review hooks\n  2. Trust all and continue\n  3. Continue without trusting (hooks won't run)\n\n  enter confirm · esc skip";

  // Screens from the 0.172 survey (2026-12-08), trimmed to their last lines.
  const ST: &str = "  GPT-5.6-Luna low · ~/w";
  fn under(top: &str, hint: &str) -> String {
    format!("› hi\n\n• ok\n\n{top}\n{ST}\n{hint}")
  }

  #[test]
  fn numbered_reply_does_not_hold_the_next_message() {
    let answer = "• 1. 첫 항목\n  2. 두 번째 항목\n  3. 마지막 항목";
    for hint in ["  ← for agents · ? for shortcuts", ""] {
      assert_eq!(bottom(&under(&format!("{answer}\n\n› Ask Codex to do anything"), hint)), Bottom::Free);
    }
    assert_eq!(bottom(&under(&format!("{answer}\n\n› draft"), "")), Bottom::Held);
    assert_eq!(bottom(ASKING), Bottom::Away);
    assert_eq!(bottom(HOOKS), Bottom::Away);
    assert_eq!(bottom("› Ask Codex to do anything\n  1. Allow\n  2. Cancel"), Bottom::Away);
  }

  #[test]
  fn the_bottom_of_the_screen() {
    use Bottom::*;
    // Free: the idle hint under the input line, with or without the warnings
    // count at its right, a turn running or not.
    assert_eq!(bottom(&under("› Ask Codex to do anything", "  ← for agents · ? for shortcuts")), Free);
    assert_eq!(bottom(&under("› Ask Codex to do anything", "  ← for agents · ? for shortcuts            ⚠ 2 warnings · f2 to view")), Free);
    assert_eq!(bottom(&under("• Working (3s • esc to interrupt)\n\n› Ask Codex to do anything", "  ← for agents · ? for shortcuts")), Free);
    // Held: text on the line, and the modes that own it.
    assert_eq!(bottom(&under("› draft text", "  tab to queue message")), Held);
    assert_eq!(bottom(&under("› q", "                         ⚠ 2 warnings · f2 to view")), Held);
    // No warnings to count: nothing under the status line at all.
    assert_eq!(bottom(&under("› my draft", "")), Held);
    assert_eq!(bottom(&under("› Ask Codex to do anything", "")), Free);
    assert_eq!(bottom(&under("› Ask Codex to do anything", "  esc again to edit previous message")), Held);
    assert_eq!(bottom(&under("› Ask Codex to do anything", "  reverse-i-search:")), Held);
    assert_eq!(bottom(&under("› Ask Codex to do anything", "  Browsing transcript · ↑↓/jk scroll")), Held);
    assert_eq!(bottom(&under("  /keymap customize\n› Ask Codex to do anything", "  ? / esc close")), Away);
    assert_eq!(bottom(&under("› line one\n  line two\n  line three\n  line four", "  tab to queue message")), Held);
    assert_eq!(input_text(&under("› draft text", "  tab to queue message")).as_deref(), Some("draft text"));
    assert_eq!(input_text(&under("› [Pasted Content 1499 chars]", "  tab to queue message")).as_deref(), Some("[Pasted Content 1499 chars]"));
    assert_eq!(input_text(&under("› Ask Codex to do anything", "  ← for agents · ? for shortcuts")), None);
    // Not the input line, though a "› " stands at the left edge.
    let rename = "  >_ OpenAI Codex (v0.172.0)\n\n  Name thread\n\n› Type a name and press Enter\n\n  enter submit · esc back";
    assert_eq!(bottom(rename), Away);
    let memories = format!("        Enable memories?\n      › 1. Yes, enable  Save on the server\n        2. Not now      Keep memories disabled\n        enter select · esc back\n\n› Ask Codex to do anything\n{ST}");
    assert_eq!(bottom(&memories), Away);
    let theme = "  Select Syntax Theme\n  catppuccin-macchiato\n› catppuccin-mocha (current)\n↓\n  enter select · esc back";
    assert_ne!(bottom(theme), Free);
    let mention = format!("  Mentions\n› Browser               Control the in-app browser\n  Pets                  Create pets\n↓\n  enter/tab insert · esc close · ↑/↓ select · ←/→ filter\n\n› @\n{ST}");
    assert_ne!(bottom(&mention), Free);
    // Neither an input line nor numbered rows.
    let warnings = "  >_ OpenAI Codex (v0.172.0)\n     ~/w\n\n  Warnings · 1 of 2 · Startup\n\n  Running without the shared background server\n\n  k keep & next · esc dismiss & close · ⌃o copy · ←/→ warning";
    assert_eq!(bottom(warnings), Away);
    assert_eq!(screen_title(warnings).as_deref(), Some("k keep & next · esc dismiss & close · ⌃o copy · ←/→ warning"));
    let resume = " Resume a previous session\n Type to search\n  › 2s ago      Reply with one\n    3s ago      Reply ok\n────\n enter resume   ⌃a archive   esc exit   ⌃c exit\n ⌃o comfortable view   ⌃t transcript";
    assert_eq!(bottom(resume), Away);
    assert_eq!(screen_title(resume).as_deref(), Some("enter resume   ⌃a archive   esc exit   ⌃c exit"));
    // A panel beside the input line, whose idle hint stays where it was.
    let presets = "      ─ Presets ──────\n› Ask Codex to do anything              No presets saved. Press n to create one.\n  GPT-5.6-Luna low · ~/w                 n · new   s · from settings   e · edit   d · delete   esc · close\n  ← for agents · ? for shortcuts                              ⚠ 2 warnings · f2 to view";
    assert_eq!(bottom(presets), Away);
    let locked = "› hi\n\n• one\n\n  🔒  This conversation is open in another app\n      Close it there and press R to continue here.\n\n   r retry   f fork   ←/esc command center   ⌃c/q exit   ⌃t transcript";
    assert_eq!(bottom(locked), Away);
    assert_eq!(blocked(locked), Some("locked"));
  }

  #[test]
  fn compact_tools_are_not_streamed_as_prose() {
    let screen = |body: &str| format!("› 확인해줘\n\n{body}\n\n› Ask Codex to do anything\n  ? for shortcuts");
    let tools = "  ▸ 6 tool calls · Ran cd project && sed -n\n  244,310p TurnView.tsx";
    assert_eq!(extract(&screen(&format!("• 원인을 확인하겠습니다.\n{tools}"))), None);
    assert_eq!(extract(&screen("• 확인합니다. ▸ 1 tool call · Ran pwd")), None);
    assert_eq!(extract_tail(&screen(tools)), None);
    let working = "• Working (3s • esc to interrupt)";
    for reply in ["수정", "수정 중입니다.", "수정 중입니다.\n  두 번째 줄입니다."] {
      let frame = screen(&format!("• 원인을 확인하겠습니다.\n{tools}\n\n• {reply}\n\n{working}"));
      assert_eq!(extract(&frame), Some(reply.replace("\n  ", "\n")));
    }
    assert_eq!(extract(&screen("• 6 tool calls are available.")).as_deref(), Some("6 tool calls are available."));
    assert_eq!(extract_tail(&screen(&format!("  앞줄\n  다음줄\n{working}"))).unwrap(), ["앞줄", "다음줄"]);
  }

  #[test]
  fn screens() {
    assert!(has_input_box(IDLE));
    assert!(!has_input_box(ASKING));
    assert!(!has_input_box(HOOKS));
    assert_eq!(extract(IDLE).as_deref(), Some("pong"));
    let m = crate::services::clichat::preview::menu(ASKING).unwrap();
    assert_eq!(m.options.len(), 3);
    assert_eq!(m.selected, 0);
    // Codex's "tell Codex what to do differently" cancels: nothing to type.
    assert!(!m.options[2].input);
    let h = crate::services::clichat::preview::menu(HOOKS).unwrap();
    assert_eq!(h.options[1].label, "Trust all and continue");
    assert_eq!(h.title, "6 hooks are new or changed. Hooks can run outside the sandbox after you trust them.");
    assert_eq!(blocked("Sign in with ChatGPT"), Some("login"));
    let working = "› hi\n\n• Working (3s • esc to interrupt)\n\n› Ask Codex to do anything\n  ? for shortcuts";
    assert_eq!(extract(working), None);
    // 0.172: list items drawn as bullets, "Worked for" under the reply, a
    // new line under the input.
    let listed = "› hi\n\n• Explored\n  └ Read a.txt\n\n• • a.txt contained “hello”.\n  • The directory had two entries.\n\n  Rivers wander\n\n  Worked for 6s • 2:09 PM\n\n› Ask Codex to do anything\n\n  GPT-5.6-Luna low · /w · Inspect files\n  ← for agents · ? for shortcuts";
    assert!(has_input_box(listed));
    assert_eq!(extract(listed).as_deref(), Some("- a.txt contained “hello”.\n- The directory had two entries.\n\nRivers wander"));
    // What /status printed (0.172), and commands that print nothing to read.
    let status = "  >_ OpenAI Codex (v0.172.0)\n\n/status\n\n  Model:        GPT-5.6-Luna\n  Weekly limit: 99% left\n\n› Ask Codex to do anything\n\n  GPT-5.6-Luna low · /w\n  ← for agents · ? for shortcuts";
    assert_eq!(command_output(status, "/status", &EchoMark::default()).as_deref(), Some("Model:        GPT-5.6-Luna\nWeekly limit: 99% left"));
    assert_eq!(command_output(status, "/mcp", &EchoMark::default()), None);
    // The screen still shows the last run: this run's echo is not there yet.
    assert_eq!(command_output(status, "/status", &echo_mark(status, "/status")), None);
    // The scrollback was full: an old echo went out as this one came in, so
    // the count stands still. This run's echo is the one right under what
    // was last above the input line when it was typed.
    let was = format!("{}/status\n\n  old output\n\n• An answer\n  to something\n\n› Ask Codex to do anything\n  ? for shortcuts", "old line\n".repeat(crate::services::pty::MODEL_SCROLLBACK));
    let mark = echo_mark(&was, "/status");
    assert_eq!((mark.count, mark.above.len()), (1, 3));
    let ran = format!("{}  old output\n\n• An answer\n  to something\n\n/status\n\n  new output\n\n› Ask Codex to do anything\n  ? for shortcuts", "old line\n".repeat(crate::services::pty::MODEL_SCROLLBACK));
    assert_eq!(command_output(&ran, "/status", &mark).as_deref(), Some("new output"));
    // The old echo with the screen under it laid out again is not a run,
    // full scrollback or not.
    let redrawn = was.replace("  to something", "  to\n  something");
    assert_eq!(command_output(&redrawn, "/status", &mark), None);
    assert_eq!(command_output(&was, "/status", &mark), None);
    // A reply longer than the screen: its "• " line is gone, the rest is read
    // from under the prompt on the top row and joined to what was read before.
    let off = "› Write thirty paragraphs\n \n  Second, two.\n \n  Third, three.\n \n  Fourth, four.\n  Fifth, five.\n \n  Sixth, six is being wri\n\n› Ask Codex to do anything\n  ? for shortcuts";
    assert_eq!(extract(off), None);
    let tail = extract_tail(off).unwrap();
    assert_eq!(tail.first().map(String::as_str), Some("Second, two."));
    assert_eq!(tail.last().map(String::as_str), Some("Sixth, six is being wri"));
    // The lines still being laid out (a blank line not drawn yet, the last
    // one half written) are taken from the screen as they are now.
    let prev = "First, one.\n\nSecond, two.\n\nThird, three.\n\nFourth, four.\n\nFifth, five.\nSixth, s";
    assert_eq!(continue_reply(prev, &tail).as_deref(), Some("First, one.\n\nSecond, two.\n\nThird, three.\n\nFourth, four.\nFifth, five.\n\nSixth, six is being wri"));
    // Not the same text where they overlap, or too little in common: not joined.
    assert_eq!(continue_reply("First.\n\nSecond, two.\n\nThird, other.\n\nFourth, four.\n\nFifth, five.\n\nSixth", &tail), None);
    assert_eq!(continue_reply("Second, two.\nx\ny\nz", &tail), None);
    // A list longer than the screen: its items read as extract reads them.
    let items = extract_tail("› List\n\n    • one\n    • two\n    • three\n    • four\n    • five\n    • six\n\n› Ask Codex to do anything\n  ? for shortcuts").unwrap();
    assert_eq!(continue_reply("Items:\n\n  - one\n  - two\n  - three\n  - four\n  - fi", &items).as_deref(), Some("Items:\n\n  - one\n  - two\n  - three\n  - four\n  - five\n  - six"));
    // The first line still on the screen: that is extract's.
    assert_eq!(extract_tail("› Hi\n\n• A reply\n  more\n\n› Ask Codex to do anything\n  ? for shortcuts"), None);
    // No echo, one "• " line: the answer of /pwd. The last reply standing
    // there before the command is not it.
    let idle = "• An earlier answer\n  of two lines\n\n› Ask Codex to do anything\n  ? for shortcuts";
    let mark = echo_mark(idle, "/pwd");
    assert_eq!(command_output(idle, "/pwd", &mark), None);
    let pwd = "• An earlier answer\n  of two lines\n\n• Current working directory: /w\n\n› Ask Codex to do anything\n  ? for shortcuts";
    assert_eq!(command_output(pwd, "/pwd", &mark).as_deref(), Some("Current working directory: /w"));
    let ps = "• Current working directory: /w\n\n/ps\n\nBackground terminals\n\n  • No background terminals running.\n\n› Ask Codex to do anything\n  ? for shortcuts";
    assert_eq!(command_output(ps, "/ps", &echo_mark(pwd, "/ps")).as_deref(), Some("Background terminals\n\n• No background terminals running."));
    assert_eq!(command_output("/compact\n\n• Context compacted · 4s\n\n› Ask Codex to do anything\n  ? for shortcuts", "/compact", &EchoMark::default()), None);
    // Longer than the screen: the echo is in the scrollback.
    let long = format!("/mcp\n{}\n\n› Ask Codex to do anything\n  ? for shortcuts", (0..80).map(|i| format!("  • server {i}")).collect::<Vec<_>>().join("\n"));
    assert_eq!(command_output(&long, "/mcp", &EchoMark::default()).map(|t| t.lines().count()), Some(80));
    // Two columns, Codex's MCP approval as the probe saw it.
    let mut m = crate::services::clichat::preview::menu("  Allow the riven MCP server to run tool \"riven_echo\"?\n\n  › 1. Allow                   Run the tool and continue\n    2. Allow for this session  Run the tool and remember this choice for this session\n    3. Cancel                  Cancel this tool call\n  enter to submit | esc to cancel").unwrap();
    crate::services::clichat::preview::two_columns(&mut m);
    assert_eq!(m.options[1].label, "Allow for this session (Run the tool and remember this choice for this session)");
    // A run of spaces that is not a column is left alone.
    let mut plain = crate::services::clichat::preview::menu("› 1. Yes,   proceed\n  2. No   thanks, not now\n\n  Press enter to confirm").unwrap();
    crate::services::clichat::preview::two_columns(&mut plain);
    assert_eq!(plain.options[0].label, "Yes,   proceed");
    use crate::services::mcp::{asks_first, is_riven_tool};
    assert!(is_riven_tool("mcp__riven__riven_api_request") && !is_riven_tool("mcp__other__riven_agents") && !is_riven_tool("mcp__rivenx__riven_agents"));
    let none = serde_json::json!({});
    for free in ["riven_ask_agent", "riven_note_write", "riven_browser_read", "riven_db_query", "riven_open_panel", "riven_screenshot"] {
      assert!(!asks_first(free, &none), "{free}");
    }
    // Outside riven, or a file written: asked about. So is a tool nobody listed.
    for asked in ["riven_api_request", "riven_browser_eval", "riven_browser_click", "riven_browser_fill", "riven_browser_open", "riven_open_browser", "riven_browser_go", "riven_doc_write", "riven_note_save_file", "riven_note_new_thing", "riven_new_tool"] {
      assert!(asks_first(asked, &none), "{asked}");
    }
    // A terminal's command is the page's to ask about (it shows the command).
    assert!(!asks_first("riven_open_panel", &serde_json::json!({ "kind": "terminal", "command": "claude" })));
    // Not a string: the page still reads it as a URL.
    assert!(asks_first("riven_open_panel", &serde_json::json!({ "kind": "browser", "url": ["https://a.b"] })));
    assert!(asks_first("riven_screenshot", &serde_json::json!({ "url": 1 })) && !asks_first("riven_screenshot", &serde_json::json!({ "url": null })));
    assert!(asks_first("riven_open_panel", &serde_json::json!({ "kind": "browser", "url": "https://a.b" })));
    assert!(!asks_first("riven_open_panel", &serde_json::json!({ "kind": "chat", "agent": "codex", "message": "hi", "command": " " })));
    assert!(asks_first("riven_screenshot", &serde_json::json!({ "url": "https://a.b" })));
    let center = "  Agent command center  Group: Project  g\n   All 3   Needs you 0   Working 0   Ready 1   Inactive 2\n  ────\n      Tasks\n  ~/w  2\n    ○ First task\n  › ○ Reply pong\n      Show more\n  ? help  esc back  ↑/↓ move  enter open  n new";
    assert!(!has_input_box(center));
    assert_eq!(blocked(center), Some("agents"));
    assert_eq!(blocked("› Ask Codex to do anything\n  ? for shortcuts"), None);
    let trust = "  Folder access\n  /w\n\n  Trust this folder? Codex can read, edit, and run files here.\n\n› 1. Trust and continue\n  2. Back to Agent Command Center\n\n  enter continue · esc back";
    assert!(!has_input_box(trust));
    assert_eq!(crate::services::clichat::preview::menu(trust).unwrap().options[0].label, "Trust and continue");
  }
}

#[cfg(test)]
mod bordered_input {
  use super::*;

  #[test]
  fn bordered_input_keeps_drafts_and_dialogs_out_of_the_send_path() {
    let rule = "─".repeat(80);
    let frame = |s: &str, footer: &str| format!("{rule}\n› {s}\n{rule}\n  {footer}");
    assert_eq!(bottom(&frame("초안", "tab to queue message")), Bottom::Held);
    assert_eq!(bottom(&frame("첫 줄\n  다음 줄", "")), Bottom::Held);
    assert_eq!(bottom(&frame("1. Allow", "enter to submit | esc to cancel")), Bottom::Away);
    assert_eq!(bottom(&frame("Ask Codex to do anything", "enter submit · esc back")), Bottom::Away);
  }

  #[test]
  fn only_the_composer_rules_are_removed_from_stream_and_command_output() {
    let rule = "─".repeat(220);
    let frame = |s: &str| format!("{s}\n{rule}\n› Ask Codex to do anything\n{rule}\n  ? for shortcuts");
    assert_eq!(extract(&frame("› hi\n• 첫 문장\n  ──────────  ──────────\n  다음 문장\n• Working (3s • esc to interrupt)")).as_deref(),
      Some("첫 문장\n──────────  ──────────\n다음 문장"));
    let before = echo_mark(&frame(""), "/pwd");
    assert_eq!(command_output(&frame("• Current working directory: /w"), "/pwd", &before).as_deref(), Some("Current working directory: /w"));
  }
}
